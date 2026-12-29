/**
 * One password-manager item.
 *
 * Nothing secret is on screen, or even in memory, until the user asks: opening
 * the dialog only shows what the list already carried (title, username, site).
 * Reveal, copying a secret and Edit each make one audited reveal request.
 * Revealed values live in this component's state and go away when it unmounts.
 *
 * Custom fields (ADR PASS-012) are sealed with the rest, labels included, so
 * they only show after a reveal. A hidden one stays masked until it is shown
 * on its own.
 */

import { useId, useState } from 'react';
import { ExternalLink, Eye, EyeOff, Loader2, Mail, Phone } from 'lucide-react';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupTextarea,
} from '@weldsuite/ui/components/input-group';
import { Label } from '@weldsuite/ui/components/label';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import type {
  WeldPassCustomField,
  WeldPassItem,
  WeldPassItemFields,
  WeldPassRevealedItem,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';
import { customFieldKindOf } from '@weldsuite/app-api-client/schemas/weldpass-passwords';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import {
  useDeleteWeldPassItem,
  useRevealWeldPassItem,
  useWeldPassHealth,
} from '@/hooks/queries/use-weldpass-passwords-queries';
import { TimeAgo, errorMessage } from '../../components/shared';
import { cn } from '@/lib/utils';
import {
  customFieldHref,
  formatCustomFieldDate,
  safeHref,
} from '@weldsuite/app-api-client/schemas/weldpass-items';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { usePasswordsT } from '../lib/use-passwords-t';
import { CopyButton } from './copy-button';
import { ItemHistoryPanel } from './item-history-panel';
import { PasskeysSection } from './passkeys-section';
import { TotpCode } from './totp-code';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';

const MASK = '••••••••••••';

type DetailTab = 'details' | 'history';

/** A field of the revealed document, by name. Every field is a string. */
function readField(fields: WeldPassItemFields, key: string): string {
  return (fields as Record<string, string>)[key] ?? '';
}

function Field({
  label,
  htmlFor,
  children,
}: Readonly<{ label: string; htmlFor?: string; children: React.ReactNode }>) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

/** A value shown in a read-only input, with its actions inside the right edge. */
function ReadOnlyField({
  label,
  value,
  mono,
  multiline,
  actions,
}: Readonly<{
  label: string;
  value: string;
  mono?: boolean;
  multiline?: boolean;
  actions?: React.ReactNode;
}>) {
  const id = useId();
  const className = cn(mono && 'font-mono');
  return (
    <Field label={label} htmlFor={id}>
      <InputGroup>
        {multiline ? (
          <InputGroupTextarea id={id} readOnly value={value} className={className} />
        ) : (
          <InputGroupInput id={id} readOnly value={value} placeholder="—" className={className} />
        )}
        {actions && (
          <InputGroupAddon align="inline-end" className="gap-1">
            {actions}
          </InputGroupAddon>
        )}
      </InputGroup>
    </Field>
  );
}

/** The button a field with a link gets, by kind: open, mail or call. */
const LINK_ACTIONS = {
  url: { icon: ExternalLink, label: 'customFields.openLink' },
  email: { icon: Mail, label: 'customFields.sendEmail' },
  phone: { icon: Phone, label: 'customFields.call' },
} as const;

/** One revealed custom field, shown the way its kind wants it. */
function CustomFieldRow({
  field,
  shown,
  onToggle,
}: Readonly<{ field: WeldPassCustomField; shown: boolean; onToggle: () => void }>) {
  const tp = usePasswordsT();
  const { intlLocale } = useDateLocale();
  const label = field.label.trim() || tp('customFields.unnamed');
  const kind = customFieldKindOf(field.kind);
  const empty = field.value === '';
  const hidden = kind === 'hidden';

  let value = field.value;
  if (hidden && !shown && !empty) value = MASK;
  else if (kind === 'date') value = formatCustomFieldDate(field.value, intlLocale);

  const href = customFieldHref(kind, field.value);
  const link = kind === 'email' || kind === 'phone' ? LINK_ACTIONS[kind] : LINK_ACTIONS.url;
  const linkLabel = tp(link.label);
  const LinkIcon = link.icon;
  const toggleLabel = tp(shown ? 'customFields.hide' : 'customFields.show', { label });

  return (
    <ReadOnlyField
      label={label}
      value={value}
      mono={hidden}
      multiline={kind === 'multiline' && !empty}
      actions={
        empty ? undefined : (
          <>
            {hidden && (
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                onClick={onToggle}
                aria-pressed={shown}
                aria-label={toggleLabel}
                title={toggleLabel}
              >
                {shown ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
              </Button>
            )}
            {href && (
              <Button asChild variant="ghost" size="icon-xs">
                <a
                  href={href}
                  target={kind === 'url' ? '_blank' : undefined}
                  rel="noopener noreferrer"
                  aria-label={linkLabel}
                  title={linkLabel}
                >
                  <LinkIcon className="size-3.5" />
                </a>
              </Button>
            )}
            <CopyButton
              compact
              resolve={() => field.value}
              label={tp('customFields.copy', { label })}
            />
          </>
        )
      }
    />
  );
}

export function ItemDetailDialog({
  item,
  vaultName,
  canEdit,
  onClose,
  onEdit,
  onMove,
  onRestored,
}: Readonly<{
  item: WeldPassItem;
  vaultName: string;
  canEdit: boolean;
  onClose: () => void;
  /** Receives the decrypted item to prefill the form with. */
  onEdit: (revealed: WeldPassRevealedItem) => void;
  onMove: (item: WeldPassItem) => void;
  /** Fired after an earlier version was restored from the History tab. */
  onRestored: () => void;
}>) {
  const tp = usePasswordsT();
  const reveal = useRevealWeldPassItem();
  const deleteItem = useDeleteWeldPassItem();
  const { data: health } = useWeldPassHealth(item.type === 'login');
  const leaked = health?.items.some((entry) => entry.id === item.id && entry.issues.includes('leaked'));

  const [revealed, setRevealed] = useState<WeldPassRevealedItem | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [tab, setTab] = useState<DetailTab>('details');
  // Hidden custom fields the person chose to show, by id.
  const [shownFields, setShownFields] = useState<ReadonlySet<string>>(() => new Set());
  const customFieldsHeadingId = useId();

  // History lists what was saved and can roll it back, so it follows the
  // write actions: editors and up.
  const tabs: PageTab[] = [
    { id: 'details', label: tp('detail.tabDetails') },
    ...(canEdit ? [{ id: 'history', label: tp('detail.history') }] : []),
  ];

  const fields = revealed?.fields ?? null;
  const customFields = revealed?.customFields ?? [];
  const href = safeHref(item.url);

  function hide() {
    setRevealed(null);
    setShownFields(new Set());
  }

  function toggleShown(fieldId: string) {
    setShownFields((current) => {
      const next = new Set(current);
      if (!next.delete(fieldId)) next.add(fieldId);
      return next;
    });
  }

  function fetchRevealed() {
    return reveal.mutateAsync({ vaultId: item.vaultId, itemId: item.id });
  }

  async function toggleReveal() {
    if (revealed) {
      hide();
      return;
    }
    setFailure(null);
    try {
      setRevealed(await fetchRevealed());
    } catch (err) {
      setFailure(errorMessage(err, tp('detail.revealFailed')));
    }
  }

  /**
   * The value to copy. When the item is already revealed it is read from
   * there; otherwise it is fetched, copied and dropped, so the field on screen
   * stays masked.
   */
  function copyField(key: string) {
    return async () => {
      const source = fields ?? (await fetchRevealed()).fields;
      return readField(source, key);
    };
  }

  async function startEdit() {
    setFailure(null);
    try {
      onEdit(revealed ?? (await fetchRevealed()));
    } catch (err) {
      setFailure(errorMessage(err, tp('detail.revealFailed')));
    }
  }

  async function remove() {
    try {
      await deleteItem.mutateAsync({ vaultId: item.vaultId, itemId: item.id });
      onClose();
    } catch (err) {
      setConfirmingDelete(false);
      setFailure(errorMessage(err, tp('detail.deleteFailed')));
    }
  }

  const copyError = (err: unknown) => setFailure(errorMessage(err, tp('detail.revealFailed')));
  const revealButton = (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      onClick={() => void toggleReveal()}
      disabled={reveal.isPending}
      aria-label={revealed ? tp('detail.hide') : tp('detail.reveal')}
      title={revealed ? tp('detail.hide') : tp('detail.reveal')}
    >
      {reveal.isPending && <Loader2 className="size-3.5 animate-spin" />}
      {!reveal.isPending &&
        (revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />)}
    </Button>
  );

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent
          // The title and the buttons stay in view; what is between them scrolls.
          // On a phone it is centred below the app's 56px header, which lies over dialogs.
          className="flex max-h-[calc(100dvh-2rem)] flex-col max-md:top-[calc(50%+28px)] max-md:max-h-[calc(100dvh-56px-1.5rem)] sm:max-w-[38rem]"
          aria-describedby={undefined}
          // Focus the dialog, not its first field: a read-only input with a
          // focus ring reads as editable.
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <DialogHeader>
            <DialogTitle className="truncate pr-6 leading-6">{item.title}</DialogTitle>
          </DialogHeader>

          <div className="-mx-6 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-6 py-1">
            <PageTabs
              tabs={tabs}
              activeTab={tab}
              onTabChange={(id) => setTab(id as DetailTab)}
              className="mb-5"
            />

            <ErrorBanner error={failure} onDismiss={() => setFailure(null)} />

            {leaked && (
              <InfoBanner
                variant="danger"
                title={tp('detail.leakedTitle')}
                action={
                  canEdit ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void startEdit()}
                      disabled={reveal.isPending}
                    >
                      {tp('detail.changePassword')}
                    </Button>
                  ) : undefined
                }
              >
                {tp('detail.leakedBody')}
              </InfoBanner>
            )}

            {tab === 'history' && (
              <ItemHistoryPanel
                item={item}
                onRestored={() => {
                  // The revealed copy is the old version now.
                  hide();
                  setTab('details');
                  onRestored();
                }}
              />
            )}

            {tab === 'details' && (
              <>
                {item.type === 'login' && (
                  <>
                    <ReadOnlyField
                      label={tp('fields.username')}
                      value={item.subtitle ?? ''}
                      actions={
                        item.subtitle ? (
                          // The username is on the list already; no reveal needed.
                          <CopyButton
                            compact
                            resolve={() => item.subtitle ?? ''}
                            label={tp('detail.copyUsername')}
                          />
                        ) : undefined
                      }
                    />

                    <ReadOnlyField
                      label={tp('fields.password')}
                      value={fields ? readField(fields, 'password') : MASK}
                      mono
                      actions={
                        <>
                          {revealButton}
                          <CopyButton
                            compact
                            resolve={copyField('password')}
                            label={tp('detail.copyPassword')}
                            onError={copyError}
                          />
                        </>
                      }
                    />

                    {href && (
                      <ReadOnlyField
                        label={tp('fields.website')}
                        value={item.url ?? ''}
                        actions={
                          <Button asChild variant="ghost" size="icon-xs" className="-mr-2">
                            <a
                              href={href}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={tp('detail.openWebsite')}
                              title={tp('detail.openWebsite')}
                            >
                              <ExternalLink className="size-3.5" />
                            </a>
                          </Button>
                        }
                      />
                    )}

                    {item.hasTotp && (
                      <Field label={tp('fields.totp')}>
                        <TotpCode vaultId={item.vaultId} itemId={item.id} />
                      </Field>
                    )}

                    {fields && readField(fields, 'notes') && (
                      <ReadOnlyField
                        label={tp('fields.notes')}
                        value={readField(fields, 'notes')}
                        multiline
                      />
                    )}
                  </>
                )}

                {item.type === 'note' && (
                  <ReadOnlyField
                    label={tp('fields.content')}
                    value={fields ? readField(fields, 'content') : MASK}
                    mono={!fields}
                    multiline={!!fields}
                    actions={revealButton}
                  />
                )}

                {item.type === 'card' && (
                  <>
                    <ReadOnlyField
                      label={tp('fields.number')}
                      value={fields ? readField(fields, 'number') : item.subtitle || MASK}
                      mono
                      actions={
                        <>
                          {revealButton}
                          <CopyButton
                            compact
                            resolve={copyField('number')}
                            label={tp('detail.copyNumber')}
                            onError={copyError}
                          />
                        </>
                      }
                    />
                    <ReadOnlyField
                      label={tp('fields.cardholder')}
                      value={fields ? readField(fields, 'cardholder') : MASK}
                      mono={!fields}
                    />
                    <div className="grid grid-cols-2 gap-4">
                      <ReadOnlyField
                        label={tp('fields.expiry')}
                        value={fields ? readField(fields, 'expiry') : MASK}
                        mono={!fields}
                      />
                      <ReadOnlyField
                        label={tp('fields.cvc')}
                        value={fields ? readField(fields, 'cvc') : MASK}
                        mono={!fields}
                        actions={
                          <CopyButton
                            compact
                            resolve={copyField('cvc')}
                            label={tp('detail.copyCvc')}
                            onError={copyError}
                          />
                        }
                      />
                    </div>
                    {fields && readField(fields, 'notes') && (
                      <ReadOnlyField
                        label={tp('fields.notes')}
                        value={readField(fields, 'notes')}
                        multiline
                      />
                    )}
                  </>
                )}

                {!revealed && item.templateId && (
                  <div className="flex items-center justify-between gap-3 rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
                    <span>{tp('customFields.revealHint')}</span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void toggleReveal()}
                      disabled={reveal.isPending}
                    >
                      {tp('detail.reveal')}
                    </Button>
                  </div>
                )}

                {customFields.length > 0 && (
                  <section aria-labelledby={customFieldsHeadingId} className="space-y-4">
                    <h3 id={customFieldsHeadingId} className="text-sm font-medium">
                      {tp('customFields.title')}
                    </h3>
                    {customFields.map((field) => (
                      <CustomFieldRow
                        key={field.id}
                        field={field}
                        shown={shownFields.has(field.id)}
                        onToggle={() => toggleShown(field.id)}
                      />
                    ))}
                  </section>
                )}

                {item.type === 'login' && revealed?.passkeys && (
                  <PasskeysSection
                    passkeys={revealed.passkeys}
                    canEdit={canEdit}
                    onError={setFailure}
                    onDeleted={(passkeyId) =>
                      setRevealed((current) =>
                        current
                          ? {
                              ...current,
                              passkeys: current.passkeys?.filter((p) => p.id !== passkeyId),
                            }
                          : current,
                      )
                    }
                  />
                )}

                <div className="space-y-1 text-xs text-muted-foreground">
                  <p className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary">{tp(`types.${item.type}`)}</Badge>
                    <span>{vaultName}</span>
                    <span aria-hidden>·</span>
                    <span>
                      {tp('detail.updated')} <TimeAgo value={item.updatedAt} /> · v{item.version}
                    </span>
                  </p>
                  <p>{tp('detail.auditNote')}</p>
                </div>
              </>
            )}
          </div>

          {canEdit && (
            <DialogFooter className="flex-row justify-end">
              <Button
                type="button"
                variant="ghost"
                className="text-destructive hover:text-destructive"
                onClick={() => setConfirmingDelete(true)}
              >
                {tp('detail.delete')}
              </Button>
              <Button type="button" variant="outline" onClick={() => onMove(item)}>
                {tp('detail.move')}
              </Button>
              <Button type="button" onClick={() => void startEdit()}>
                {tp('detail.edit')}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmingDelete}
        onOpenChange={setConfirmingDelete}
        title={tp('detail.deleteTitle', { title: item.title })}
        description={tp('detail.deleteDescription')}
        confirmLabel={tp('detail.delete')}
        cancelLabel={tp('common.cancel')}
        variant="destructive"
        onConfirm={remove}
      />
    </>
  );
}
