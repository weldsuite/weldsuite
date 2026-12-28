import { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { toast } from 'sonner';
import type { Publication, PublicationAccess } from '@weldsuite/app-api-client/schemas/presentations';
import { DateInput } from '@weldsuite/ui/components/date-input';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Switch } from '@weldsuite/ui/components/switch';
import { usePublication, usePublicationMutations, useSlidesSettings } from '@/hooks/queries/use-presentation-queries';
import { useI18n } from '@/lib/i18n/provider';
import { FIELD } from '../editor/panels/panel-ui';

const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** A link the server gave as a path is made absolute for copying. */
const absolute = (url: string) => (url.startsWith('/') ? `${window.location.origin}${url}` : url);

/** `yyyy-mm-dd` of an ISO time, in the local zone, for a date input. */
function dateValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The end of the chosen day, local, as an ISO time with offset. */
function endOfDay(value: string): string | null {
  if (!value) return null;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(y!, m! - 1, d!, 23, 59, 59);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Publish a deck as a link: to the workspace, or to anyone with the link
 * (with a password and an expiry, and an embed code). A published deck can
 * follow every change or stay as it was published.
 */
export function PublishDialog({ deckId, name, canEdit, onClose }: { deckId: string; name: string; canEdit: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const tp = t.weldslides.publish;
  const publication = usePublication(deckId);
  const settings = useSlidesSettings();
  const { publish, unpublish } = usePublicationMutations(deckId);
  const current: Publication | null = publication.data ?? null;
  const publicAllowed = settings.data?.allowPublicLinks !== false;

  const [access, setAccess] = useState<PublicationAccess>('workspace');
  const [update, setUpdate] = useState(true);
  const [password, setPassword] = useState('');
  const [dropPassword, setDropPassword] = useState(false);
  const [expires, setExpires] = useState('');
  const [seeded, setSeeded] = useState(false);

  // The form starts from what is published once that has loaded.
  useEffect(() => {
    if (seeded || publication.isPending) return;
    setSeeded(true);
    if (current) {
      setAccess(current.access);
      setUpdate(current.updateAutomatically);
      setExpires(dateValue(current.expiresAt));
    }
  }, [seeded, publication.isPending, current]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(tp.copied);
    } catch {
      toast.error(tp.copyFailed);
    }
  };

  const passwordTooShort = password.length > 0 && password.length < 4;
  const save = () => {
    publish.mutate(
      {
        access,
        updateAutomatically: update,
        ...(access === 'public'
          ? {
              ...(dropPassword ? { password: null } : password ? { password } : {}),
              expiresAt: endOfDay(expires),
            }
          : {}),
      },
      {
        onSuccess: () => {
          setPassword('');
          setDropPassword(false);
          toast.success(current ? tp.updated : tp.published);
        },
        onError: () => toast.error(tp.failed),
      },
    );
  };

  const link = current ? absolute(current.url) : '';
  const embed = current?.embedUrl ? `<iframe src="${escapeAttr(current.embedUrl)}" width="960" height="540" style="border:0" allowfullscreen title="${escapeAttr(name)}"></iframe>` : '';
  const busy = publish.isPending || unpublish.isPending;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg" onKeyDown={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{tp.title}</DialogTitle>
          <DialogDescription>{tp.description}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4 text-sm">
          <fieldset className="flex flex-col gap-2" disabled={!canEdit}>
            <legend className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{tp.access}</legend>
            {(['workspace', 'public'] as const).map((value) => {
              const blocked = value === 'public' && !publicAllowed;
              return (
                <label key={value} className={`flex items-start gap-2 rounded-lg border p-3 ${access === value ? 'border-primary' : ''} ${blocked ? 'opacity-60' : 'cursor-pointer'}`}>
                  <input type="radio" name="publish-access" className="mt-1 accent-primary" checked={access === value} disabled={blocked} onChange={() => setAccess(value)} />
                  <span className="flex flex-col font-medium">
                    {tp.accessNames[value]}
                    <span className="text-xs font-normal text-muted-foreground">{blocked ? tp.publicBlocked : tp.accessHints[value]}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-col">
              <label htmlFor="publish-update" className="font-medium">
                {tp.updateAutomatically}
              </label>
              <span className="text-xs text-muted-foreground">{tp.updateHint}</span>
            </div>
            <Switch id="publish-update" checked={update} onCheckedChange={setUpdate} disabled={!canEdit} />
          </div>

          {access === 'public' && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="publish-password" className="font-medium">
                  {tp.password}
                </label>
                <input
                  id="publish-password"
                  type="password"
                  autoComplete="new-password"
                  className={FIELD}
                  value={password}
                  disabled={!canEdit || dropPassword}
                  placeholder={current?.hasPassword ? tp.passwordKept : tp.passwordNone}
                  onChange={(e) => setPassword(e.target.value)}
                  aria-invalid={passwordTooShort}
                />
                {passwordTooShort && <span className="text-xs text-destructive">{tp.passwordShort}</span>}
                {current?.hasPassword && canEdit && (
                  <label className="mt-1 flex items-center gap-2 text-xs">
                    <input type="checkbox" className="size-3.5 accent-primary" checked={dropPassword} onChange={(e) => setDropPassword(e.target.checked)} />
                    {tp.removePassword}
                  </label>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="publish-expiry" className="font-medium">
                  {tp.expires}
                </label>
                <DateInput id="publish-expiry" className={FIELD} value={expires} disabled={!canEdit} onChange={(e) => setExpires(e.target.value)} />
                <span className="text-xs text-muted-foreground">{tp.expiresHint}</span>
              </div>
            </div>
          )}

          {current && (
            <div className="flex flex-col gap-3 border-t pt-3">
              <CopyField id="publish-link" label={tp.link} value={link} copyLabel={tp.copyLink} onCopy={() => void copy(link)} />
              {embed && <CopyField id="publish-embed" label={tp.embed} value={embed} copyLabel={tp.copyEmbed} onCopy={() => void copy(embed)} />}
            </div>
          )}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {current && canEdit ? (
            <Button
              variant="ghost"
              className="text-destructive"
              disabled={busy}
              onClick={() =>
                unpublish.mutate(undefined, {
                  onSuccess: () => {
                    toast.success(tp.unpublished);
                    onClose();
                  },
                  onError: () => toast.error(tp.failed),
                })
              }
            >
              {tp.stop}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              {tp.close}
            </Button>
            {canEdit && (
              <Button disabled={busy || passwordTooShort || (access === 'public' && !publicAllowed)} onClick={save}>
                {current ? tp.update : tp.publish}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CopyField({ id, label, value, copyLabel, onCopy }: { id: string; label: string; value: string; copyLabel: string; onCopy: () => void }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <div className="flex items-center gap-1">
        <input id={id} readOnly className={`${FIELD} font-mono text-xs`} value={value} onFocus={(e) => e.currentTarget.select()} />
        <Button type="button" variant="outline" size="icon" className="size-8 shrink-0" aria-label={copyLabel} title={copyLabel} onClick={onCopy}>
          <Copy className="size-4" />
        </Button>
      </div>
    </div>
  );
}
