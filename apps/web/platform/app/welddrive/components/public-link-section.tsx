/**
 * The Share dialog's public link: a link that opens one file without signing
 * in, with an optional password, an expiry date and whether it may be
 * downloaded, and how often it was opened. Only files uploaded to WeldDrive
 * get one, and only while the workspace allows it (Settings → Apps →
 * WeldDrive). Rules: `rust/modules/core-files/src/links.rs`.
 */

import { useId, useState, type FormEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  DRIVE_LINK_PASSWORD_MAX,
  DRIVE_LINK_PASSWORD_MIN,
  type DrivePublicLink,
  type SaveDrivePublicLinkInput,
} from '@weldsuite/core-api-client/schemas/drive-links';
import { Button } from '@weldsuite/ui/components/button';
import { CopyButton } from '@weldsuite/ui/components/copy-button';
import { DatePicker } from '@weldsuite/ui/components/date-picker';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { PasswordInput } from '@weldsuite/ui/components/password-input';
import { Switch } from '@weldsuite/ui/components/switch';
import {
  useDeleteDrivePublicLink,
  useDrivePublicLink,
  useSaveDrivePublicLink,
} from '@/hooks/queries/use-drive-queries';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';

/** The address a visitor opens: the platform's own `/s/drive/<token>` page. */
export function publicLinkUrl(token: string, origin: string = window.location.origin): string {
  return `${origin}/s/drive/${encodeURIComponent(token)}`;
}

/** A picked day lasts until it ends, in the owner's own time zone. */
export function endOfDay(day: Date): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59, 59, 999);
}

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Choose, change or remove the password; the form opens on demand. */
function PasswordControl({ link, busy, onSave }: Readonly<{
  link: DrivePublicLink;
  busy: boolean;
  onSave: (input: SaveDrivePublicLinkInput, done?: () => void) => void;
}>) {
  const { t } = useI18n();
  const tl = t.welddrive.publicLink;
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const [editing, setEditing] = useState(false);
  const [password, setPassword] = useState('');
  const [tried, setTried] = useState(false);
  const tooShort = password.length < DRIVE_LINK_PASSWORD_MIN;
  // Shown once a save was tried, not while the first characters are typed.
  const showError = tried && tooShort;

  const close = () => {
    setEditing(false);
    setPassword('');
    setTried(false);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTried(true);
    if (tooShort) return;
    onSave({ password }, close);
  };

  if (editing) {
    return (
      <form onSubmit={submit} noValidate className="space-y-1.5">
        <Label htmlFor={fieldId} className="text-sm font-medium">
          {link.hasPassword ? tl.newPassword : tl.password}
        </Label>
        <p id={hintId} className="text-xs text-muted-foreground">
          {tl.passwordHint.replace('{min}', String(DRIVE_LINK_PASSWORD_MIN))}
        </p>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <PasswordInput
              id={fieldId}
              name="new-password"
              autoComplete="new-password"
              required
              minLength={DRIVE_LINK_PASSWORD_MIN}
              maxLength={DRIVE_LINK_PASSWORD_MAX}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={showError ? `${hintId} ${errorId}` : hintId}
              aria-invalid={showError || undefined}
              disabled={busy}
              autoFocus
              className="h-9"
              showLabel={tl.showPassword}
              hideLabel={tl.hidePassword}
            />
          </div>
          <Button type="submit" className="h-9 shrink-0" disabled={busy}>
            {busy && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
            {tl.savePassword}
          </Button>
          <Button type="button" variant="ghost" className="h-9 shrink-0" onClick={close} disabled={busy}>
            {tl.cancel}
          </Button>
        </div>
        {showError && (
          <p id={errorId} className="text-xs text-destructive">
            {tl.passwordTooShort.replace('{min}', String(DRIVE_LINK_PASSWORD_MIN))}
          </p>
        )}
      </form>
    );
  }

  return (
    <div className="flex items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{tl.password}</p>
        <p className="text-xs text-muted-foreground">{link.hasPassword ? tl.passwordOn : tl.passwordOff}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {link.hasPassword ? (
          <>
            <Button variant="outline" size="sm" onClick={() => setEditing(true)} disabled={busy}>
              {tl.changePassword}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => onSave({ password: null })} disabled={busy}>
              {tl.removePassword}
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={() => setEditing(true)} disabled={busy}>
            {tl.addPassword}
          </Button>
        )}
      </div>
    </div>
  );
}

function LinkSettings({ fileId, link }: Readonly<{ fileId: string; link: DrivePublicLink }>) {
  const { t } = useI18n();
  const tl = t.welddrive.publicLink;
  const { dateFnsLocale, formatMedium } = useDateLocale();
  const save = useSaveDrivePublicLink();
  const downloadId = useId();
  const expiresId = useId();
  const busy = save.isPending;
  const url = link.token ? publicLinkUrl(link.token) : null;

  const onSave = (input: SaveDrivePublicLinkInput, done?: () => void) =>
    save.mutate(
      { fileId, input },
      {
        onSuccess: () => {
          toast.success(tl.updated);
          done?.();
        },
        onError: () => toast.error(tl.failed),
      },
    );

  return (
    <div className="space-y-4 rounded-lg border border-border/60 p-3">
      {url && (
        <div className="flex items-center gap-2">
          <Input
            readOnly
            value={url}
            className="h-9 text-ellipsis font-mono text-xs"
            onFocus={(e) => e.currentTarget.select()}
            aria-label={tl.linkLabel}
          />
          <CopyButton
            value={url}
            label={tl.copy}
            showLabel
            copiedLabel={tl.copied}
            failedLabel={tl.copyFailed}
            className="h-9 shrink-0"
          />
        </div>
      )}
      {link.expired && link.expiresAt && (
        <p className="text-xs text-amber-700 dark:text-amber-400">
          {tl.expiredNote.replace('{date}', formatMedium(link.expiresAt))}
        </p>
      )}

      <PasswordControl link={link} busy={busy} onSave={onSave} />

      {/* On a phone the date goes under the text: next to it, the text had room for one word per line. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[1_1_9rem]">
          <p id={`${expiresId}-label`} className="text-sm font-medium">{tl.expires}</p>
          <p className="text-xs text-muted-foreground">{link.expiresAt ? tl.expiresHint : tl.neverExpires}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <DatePicker
            date={link.expiresAt ? new Date(link.expiresAt) : undefined}
            onDateChange={(day) => onSave({ expiresAt: day ? endOfDay(day).toISOString() : null })}
            placeholder={tl.never}
            locale={dateFnsLocale}
            formatDate={(day) => formatMedium(day)}
            disabledDays={{ before: startOfToday() }}
            disabled={busy}
            id={expiresId}
            // Read as "Expires, <date>": the button alone says only the date, or "Never".
            aria-labelledby={`${expiresId}-label ${expiresId}`}
            className="h-8 w-[150px] justify-start"
          />
          {link.expiresAt && (
            <Button variant="ghost" size="sm" onClick={() => onSave({ expiresAt: null })} disabled={busy}>
              {tl.removeExpiry}
            </Button>
          )}
        </div>
      </div>

      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor={downloadId} className="text-sm font-medium">
            {tl.allowDownload}
          </Label>
          <p className="text-xs text-muted-foreground">{tl.allowDownloadHint}</p>
        </div>
        <Switch
          id={downloadId}
          checked={link.allowDownload}
          disabled={busy}
          onCheckedChange={(allowDownload) => onSave({ allowDownload })}
        />
      </div>

      <dl className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border/60 pt-3 text-xs text-muted-foreground">
        <div className="flex gap-1">
          <dt>{tl.views}</dt>
          <dd className="font-medium text-foreground tabular-nums">{link.viewCount}</dd>
        </div>
        <div className="flex gap-1">
          <dt>{tl.downloads}</dt>
          <dd className="font-medium text-foreground tabular-nums">{link.downloadCount}</dd>
        </div>
        <div className="flex gap-1">
          <dt>{tl.lastOpened}</dt>
          <dd className="font-medium text-foreground">{link.lastViewedAt ? formatMedium(link.lastViewedAt) : tl.notOpened}</dd>
        </div>
      </dl>
    </div>
  );
}

/** Shown in the Share dialog to whoever may change the file. */
export function PublicLinkSection({ fileId, embedded = false }: Readonly<{
  fileId: string;
  /** On a view of its own (the Share dialog's Public link): no rule above it. */
  embedded?: boolean;
}>) {
  const { t } = useI18n();
  const tl = t.welddrive.publicLink;
  const switchId = useId();
  const { data: state, isLoading, isError } = useDrivePublicLink(fileId);
  const save = useSaveDrivePublicLink();
  const remove = useDeleteDrivePublicLink();
  const busy = save.isPending || remove.isPending;

  // Folders, documents and files a module keeps get no link: say nothing about it.
  if (isLoading || (state && !state.linkable)) return null;
  const frame = embedded ? '' : 'border-t border-border/60 pt-5';
  if (isError || !state) return <p className={cn(frame, 'text-sm text-destructive')}>{tl.loadFailed}</p>;

  const link = state.link;
  const unavailable = !state.allowed || !state.configured;

  const turnOn = () =>
    save.mutate(
      { fileId, input: {} },
      { onSuccess: () => toast.success(tl.created), onError: () => toast.error(tl.failed) },
    );
  const turnOff = () =>
    remove.mutate(fileId, {
      onSuccess: () => toast.success(tl.removed),
      onError: () => toast.error(tl.failed),
    });

  return (
    <div className={cn(frame, 'space-y-3')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <Label htmlFor={switchId} className="text-sm font-medium">
            {tl.title}
          </Label>
          <p className="text-xs text-muted-foreground">{link ? tl.descriptionOn : tl.description}</p>
        </div>
        <Switch
          id={switchId}
          checked={!!link}
          // A link that exists can always be turned off.
          disabled={busy || (!link && unavailable)}
          onCheckedChange={(on) => (on ? turnOn() : turnOff())}
        />
      </div>
      {!state.allowed && <p className="text-xs text-muted-foreground">{tl.notAllowed}</p>}
      {state.allowed && !state.configured && <p className="text-xs text-muted-foreground">{tl.notConfigured}</p>}
      {link && <LinkSettings fileId={fileId} link={link} />}
    </div>
  );
}
