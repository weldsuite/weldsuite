import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { MultiSelect, type MultiSelectOption } from '@weldsuite/ui/components/multi-select';
import type { MailSignatureRow } from '@weldsuite/app-api-client/domains/mail-signatures';
import type { CreateMailSignatureInput } from '@weldsuite/app-api-client';
import { useCreateMailSignature, useUpdateMailSignature } from '@/hooks/queries/use-mail-queries';
import { useAllTeamMembers } from '@/hooks/queries/use-team-queries';
import { useI18n } from '@/lib/i18n/provider';
import { getTranslations } from '@/lib/i18n';
import { sanitizeSignatureHtml, userWrittenText } from '@/app/weldmail/lib/signature';
import { SignatureContentEditor } from './signature-content-editor';
import { SignatureImageError, useSignatureImageUpload } from './use-signature-image-upload';

export interface SignatureAccountOption {
  id: string;
  email: string;
}

/** Who may use the signature: `department` is the API's name for "the people picked". */
type Visibility = MailSignatureRow['type'];
type Position = MailSignatureRow['position'];

const isBlankSignature = (html: string) => !userWrittenText(html) && !/<img\s/i.test(html);

/** "sales, nl , sales" → ["sales", "nl"]. */
export function parseTags(text: string): string[] {
  const tags = text
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean);
  return Array.from(new Set(tags));
}

/**
 * Creates or edits one signature: its body (formatting, links, images uploaded
 * or by URL), who may use it, which accounts it is for, where it sits in
 * replies, and when it goes in on its own.
 */
export function SignatureEditorDialog({
  open,
  onOpenChange,
  signature,
  accounts,
  canManageShared,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The signature being edited; none to create one. */
  signature: MailSignatureRow | null;
  accounts: SignatureAccountOption[];
  /** May create shared signatures (and so may pick who can use this one). */
  canManageShared: boolean;
}>) {
  const { t } = useI18n();
  const ts = getTranslations('settings').weldmail.signatures;
  const createSignature = useCreateMailSignature();
  const updateSignature = useUpdateMailSignature();
  const images = useSignatureImageUpload();
  const isSaving = createSignature.isPending || updateSignature.isPending;
  const isShared = signature !== null && signature.type !== 'personal';
  const { data: members } = useAllTeamMembers({ status: 'ACTIVE' });

  const contentLabelId = useId();
  const contentHintId = useId();
  const visibilityLabelId = useId();
  const positionLabelId = useId();
  const peopleId = useId();
  const peopleHintId = useId();
  const tagsId = useId();
  const tagsHintId = useId();

  const editorRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<Visibility>('personal');
  const [userIds, setUserIds] = useState<string[]>([]);
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [position, setPosition] = useState<Position>('above');
  const [tagsText, setTagsText] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [includeInReplies, setIncludeInReplies] = useState(true);
  const [includeInForwards, setIncludeInForwards] = useState(true);
  const [peopleError, setPeopleError] = useState(false);

  const people: MultiSelectOption[] = useMemo(
    () =>
      (members ?? []).map((member) => ({
        value: member.userId,
        label: member.name || ('email' in member && member.email) || member.userId,
        description: 'email' in member && member.email ? member.email : undefined,
      })),
    [members],
  );

  // Load the form each time the dialog opens. The editor mounts with the dialog,
  // so its content is written once it is there.
  useEffect(() => {
    if (!open) return undefined;
    setName(signature?.name ?? '');
    setVisibility(signature?.type ?? 'personal');
    setUserIds(signature?.type === 'department' ? (signature.userIds ?? []) : []);
    setAccountIds(signature?.accountIds ?? []);
    setPosition(signature?.position ?? 'above');
    setTagsText((signature?.tags ?? []).join(', '));
    setIsDefault(signature?.isDefault ?? false);
    setIncludeInReplies(signature?.includeInReplies ?? true);
    setIncludeInForwards(signature?.includeInForwards ?? true);
    setPeopleError(false);
    const timer = setTimeout(() => {
      if (editorRef.current) editorRef.current.innerHTML = sanitizeSignatureHtml(signature?.content ?? '');
    }, 0);
    return () => clearTimeout(timer);
  }, [open, signature]);

  const toggleAccount = (id: string, checked: boolean) => {
    setAccountIds((prev) => (checked ? [...prev, id] : prev.filter((existing) => existing !== id)));
  };

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error(ts.messages.nameRequired);
      return;
    }
    if (visibility === 'department' && userIds.length === 0) {
      setPeopleError(true);
      document.getElementById(peopleId)?.focus();
      return;
    }
    let content = sanitizeSignatureHtml(editorRef.current?.innerHTML ?? '').trim();
    if (isBlankSignature(content)) {
      toast.error(ts.messages.contentRequired);
      return;
    }
    try {
      content = await images.hostEmbeddedImages(content);
    } catch (error) {
      toast.error(error instanceof SignatureImageError ? error.message : ts.messages.imageUploadFailed);
      return;
    }
    const data: CreateMailSignatureInput = {
      name: name.trim(),
      content,
      type: visibility,
      // Only accounts the list still offers; an account removed since stays out.
      accountIds: accountIds.filter((id) => accounts.some((account) => account.id === id)),
      position,
      tags: parseTags(tagsText),
      isDefault,
      includeInReplies,
      includeInForwards,
      ...(visibility === 'department' ? { userIds } : {}),
    };
    try {
      if (signature) {
        await updateSignature.mutateAsync({ id: signature.id, ...data });
        toast.success(ts.messages.updated);
      } else {
        await createSignature.mutateAsync(data);
        toast.success(ts.messages.created);
      }
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : ts.messages.saveFailed);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{signature ? ts.editSignature : ts.newSignature}</DialogTitle>
        </DialogHeader>

        <div className="space-y-5">
          <div className="space-y-1.5">
            <Label htmlFor="signature-name">{ts.name}</Label>
            <Input
              id="signature-name"
              value={name}
              maxLength={255}
              required
              placeholder={ts.namePlaceholder}
              onChange={(e) => setName(e.target.value)}
              data-testid="signature-name-input"
            />
          </div>

          <div className="space-y-1.5">
            <Label id={contentLabelId}>{ts.content}</Label>
            <SignatureContentEditor
              editorRef={editorRef}
              labelId={contentLabelId}
              hintId={contentHintId}
              onUploadImage={images.upload}
              isUploading={images.isUploading}
            />
            <p id={contentHintId} className="text-xs text-muted-foreground">
              {ts.contentHint}
            </p>
          </div>

          {canManageShared && (
            <div className="space-y-2">
              <Label id={visibilityLabelId}>{ts.visibility}</Label>
              <RadioGroup
                aria-labelledby={visibilityLabelId}
                value={visibility}
                onValueChange={(value) => {
                  setVisibility(value as Visibility);
                  setPeopleError(false);
                }}
                className="flex flex-col gap-2 sm:flex-row sm:gap-6"
              >
                <div className="flex items-center gap-2">
                  {/* A shared signature can't be taken back to one person; others may rely on it. */}
                  <RadioGroupItem value="personal" id="signature-visibility-personal" disabled={isShared} />
                  <Label htmlFor="signature-visibility-personal" className="font-normal">{ts.visibilityPersonal}</Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="company" id="signature-visibility-company" />
                  <Label htmlFor="signature-visibility-company" className="font-normal">{ts.visibilityCompany}</Label>
                </div>
                <div className="flex items-center gap-2">
                  <RadioGroupItem value="department" id="signature-visibility-people" />
                  <Label htmlFor="signature-visibility-people" className="font-normal">{ts.visibilityPeople}</Label>
                </div>
              </RadioGroup>
              {visibility === 'department' && (
                <div className="space-y-1.5 pt-1">
                  <Label htmlFor={peopleId}>{ts.people}</Label>
                  <MultiSelect
                    id={peopleId}
                    options={people}
                    value={userIds}
                    onChange={(next) => {
                      setUserIds(next);
                      if (next.length > 0) setPeopleError(false);
                    }}
                    placeholder={ts.peoplePlaceholder}
                    searchPlaceholder={ts.peopleSearch}
                    emptyText={ts.peopleEmpty}
                    aria-label={ts.people}
                    aria-describedby={peopleHintId}
                    aria-invalid={peopleError || undefined}
                    // Inside the dialog: keeps the portaled list clickable.
                    modal
                  />
                  <p
                    id={peopleHintId}
                    role={peopleError ? 'alert' : undefined}
                    className={peopleError ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}
                  >
                    {peopleError ? ts.messages.peopleRequired : ts.peopleHint}
                  </p>
                </div>
              )}
            </div>
          )}

          {accounts.length > 1 && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium leading-none">{ts.accounts}</legend>
              <p className="text-xs text-muted-foreground">{ts.accountsHint}</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {accounts.map((account) => (
                  <div key={account.id} className="flex items-center gap-2 min-w-0">
                    <Checkbox
                      id={`signature-account-${account.id}`}
                      checked={accountIds.includes(account.id)}
                      onCheckedChange={(checked) => toggleAccount(account.id, checked === true)}
                    />
                    <Label htmlFor={`signature-account-${account.id}`} className="font-normal truncate">
                      {account.email}
                    </Label>
                  </div>
                ))}
              </div>
            </fieldset>
          )}

          <div className="space-y-3">
            <SwitchRow id="signature-default" label={ts.isDefault} checked={isDefault} onChange={setIsDefault} />
            <SwitchRow id="signature-replies" label={ts.includeInReplies} checked={includeInReplies} onChange={setIncludeInReplies} />
            <SwitchRow id="signature-forwards" label={ts.includeInForwards} checked={includeInForwards} onChange={setIncludeInForwards} />
          </div>

          <div className="space-y-2">
            <Label id={positionLabelId}>{ts.position}</Label>
            <RadioGroup
              aria-labelledby={positionLabelId}
              value={position}
              onValueChange={(value) => setPosition(value as Position)}
              className="flex flex-col gap-2 sm:flex-row sm:gap-6"
            >
              <div className="flex items-center gap-2">
                <RadioGroupItem value="above" id="signature-position-above" />
                <Label htmlFor="signature-position-above" className="font-normal">{ts.positionAbove}</Label>
              </div>
              <div className="flex items-center gap-2">
                <RadioGroupItem value="below" id="signature-position-below" />
                <Label htmlFor="signature-position-below" className="font-normal">{ts.positionBelow}</Label>
              </div>
            </RadioGroup>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={tagsId}>{ts.tags}</Label>
            <Input
              id={tagsId}
              value={tagsText}
              placeholder={ts.tagsPlaceholder}
              aria-describedby={tagsHintId}
              onChange={(e) => setTagsText(e.target.value)}
              data-testid="signature-tags-input"
            />
            <p id={tagsHintId} className="text-xs text-muted-foreground">{ts.tagsHint}</p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSaving}>
            {t.common.actions.cancel}
          </Button>
          <Button onClick={() => void handleSave()} disabled={isSaving || images.isUploading} data-testid="signature-save-btn">
            {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
            {t.common.actions.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SwitchRow({
  id,
  label,
  checked,
  onChange,
}: Readonly<{ id: string; label: string; checked: boolean; onChange: (checked: boolean) => void }>) {
  return (
    <div className="flex items-center gap-2">
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
      <Label htmlFor={id} className="font-normal">{label}</Label>
    </div>
  );
}
