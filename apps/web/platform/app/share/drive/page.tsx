/**
 * The public page of a WeldDrive file link, `/s/drive/<token>`: one file for
 * anyone with the link, no session. It asks for the password when the link
 * has one, shows images, PDFs, video and audio in the page, and offers the
 * download when the link allows it. Outside the workspace shell (`share` and
 * `s` are reserved in `lib/workspace-url.ts`), kept out of search engines and
 * Referer headers, and never shown inside another site. The data comes from
 * the server's `/public/drive/links/:token` routes; the token is the
 * credential, the access token the password gives the second one.
 */

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useParams } from '@tanstack/react-router';
import { Download, ExternalLink, FileArchive, FileAudio, FileImage, FileText, FileVideo, Link2Off, Lock, type LucideIcon } from 'lucide-react';
import { DrivePublicLinkError } from '@weldsuite/core-api-client/domains/drive-public-links';
import type { DrivePublicFile } from '@weldsuite/core-api-client/schemas/drive-links';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { Label } from '@weldsuite/ui/components/label';
import { PasswordInput } from '@weldsuite/ui/components/password-input';
import {
  useDrivePublicLinkApi,
  useDrivePublicLinkView,
  useUnlockDrivePublicLink,
} from '@/hooks/queries/use-drive-queries';
import { formatFileSize } from '@/lib/format-file-size';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { isFramed } from '../panel/framing';
import { useQuietPage } from '../use-quiet-page';
import { ShareDriveSkeleton } from '../skeletons';

/** What the page shows a file as; the server serves only these when downloads are off. */
export type PreviewKind = 'image' | 'pdf' | 'video' | 'audio' | null;

export function previewKind(file: Pick<DrivePublicFile, 'mimeType' | 'fileType'>): PreviewKind {
  const mime = (file.mimeType ?? '').split(';')[0].trim().toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return null;
}

const KIND_ICONS: Record<NonNullable<PreviewKind>, LucideIcon> = {
  image: FileImage,
  pdf: FileText,
  video: FileVideo,
  audio: FileAudio,
};

function fileIcon(file: DrivePublicFile): LucideIcon {
  const kind = previewKind(file);
  if (kind) return KIND_ICONS[kind];
  return file.fileType === 'archive' ? FileArchive : FileText;
}

/** The access token lasts for the tab, so a reload does not ask for the password again. */
const ACCESS_KEY = (token: string) => `welddrive-link-access:${token}`;

function readAccess(token: string): string | null {
  try {
    return sessionStorage.getItem(ACCESS_KEY(token));
  } catch {
    return null;
  }
}

function storeAccess(token: string, access: string | null) {
  try {
    if (access) sessionStorage.setItem(ACCESS_KEY(token), access);
    else sessionStorage.removeItem(ACCESS_KEY(token));
  } catch {
    // Storage blocked: the password is asked again after a reload.
  }
}

function Problem({ title, description, action }: Readonly<{ title: string; description: string; action?: React.ReactNode }>) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
      <EmptyState icon={Link2Off} title={title} description={description} action={action} />
    </main>
  );
}

function PasswordForm({ token, onUnlocked }: Readonly<{ token: string; onUnlocked: (access: string) => void }>) {
  const { t } = useI18n();
  const tp = t.welddrive.publicPage;
  const unlock = useUnlockDrivePublicLink(token);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // The field is disabled while the password is checked, which takes the focus away: give it back for the next try.
  useEffect(() => {
    if (error && !unlock.isPending) inputRef.current?.focus();
  }, [error, unlock.isPending]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    unlock.mutate(password, {
      onSuccess: (result) => onUnlocked(result.access),
      onError: (failure) => {
        setPassword('');
        if (failure instanceof DrivePublicLinkError && failure.isWrongPassword) setError(tp.wrongPassword);
        else if (failure instanceof DrivePublicLinkError && failure.isRateLimited) setError(tp.tooManyTries);
        else setError(tp.unlockFailed);
      },
    });
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-5 rounded-xl border border-border/60 bg-background p-6 shadow-sm">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-11 items-center justify-center rounded-full bg-muted">
            <Lock className="size-5 text-muted-foreground" aria-hidden />
          </div>
          <h1 className="text-lg font-semibold">{tp.passwordTitle}</h1>
          <p className="text-sm text-muted-foreground">{tp.passwordDescription}</p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="drive-link-password">{tp.passwordLabel}</Label>
          <PasswordInput
            ref={inputRef}
            id="drive-link-password"
            name="password"
            autoComplete="current-password"
            required
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            disabled={unlock.isPending}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'drive-link-password-error' : undefined}
            showLabel={tp.showPassword}
            hideLabel={tp.hidePassword}
          />
          {error && (
            <p id="drive-link-password-error" role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
        </div>
        <Button type="submit" className="w-full" disabled={unlock.isPending}>
          {tp.open}
        </Button>
      </form>
    </main>
  );
}

function Preview({ kind, file, src, allowDownload }: Readonly<{ kind: PreviewKind; file: DrivePublicFile; src: string; allowDownload: boolean }>) {
  const { t } = useI18n();
  const tp = t.welddrive.publicPage;
  const Icon = fileIcon(file);
  // The type says "image" or "video", but this browser can't show it (a HEIC photo, a MOV film).
  const [unplayable, setUnplayable] = useState(false);
  const onError = () => setUnplayable(true);
  switch (unplayable ? null : kind) {
    case 'image':
      return (
        <img src={src} alt={file.name} referrerPolicy="no-referrer" onError={onError} className="max-h-full max-w-full rounded-lg object-contain shadow-sm" />
      );
    case 'pdf':
      return (
        <iframe
          src={src}
          title={file.name}
          referrerPolicy="no-referrer"
          className="h-full w-full max-w-5xl rounded-lg border border-border/60 bg-background shadow-sm"
        />
      );
    case 'video':
      return (
        <video src={src} controls onError={onError} controlsList={allowDownload ? undefined : 'nodownload'} className="max-h-full max-w-full rounded-lg shadow-sm" />
      );
    case 'audio':
      return (
        <div className="flex w-full max-w-md flex-col items-center gap-4">
          <Icon className="size-12 text-muted-foreground" aria-hidden />
          <audio src={src} controls onError={onError} controlsList={allowDownload ? undefined : 'nodownload'} className="w-full" />
        </div>
      );
    default:
      return (
        <EmptyState
          icon={Icon}
          title={tp.noPreviewTitle}
          description={allowDownload ? tp.noPreviewDownload : tp.noPreviewNoDownload}
        />
      );
  }
}

function FileView({ token, access, file, allowDownload, expiresAt }: Readonly<{
  token: string;
  access: string | null;
  file: DrivePublicFile;
  allowDownload: boolean;
  expiresAt: string | null;
}>) {
  const { t } = useI18n();
  const tp = t.welddrive.publicPage;
  const { formatMedium } = useDateLocale();
  const api = useDrivePublicLinkApi();
  const kind = previewKind(file);
  const Icon = fileIcon(file);
  const details = [file.size != null ? formatFileSize(file.size) : null, expiresAt ? tp.expiresOn.replace('{date}', formatMedium(expiresAt)) : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="flex h-dvh flex-col bg-muted/30">
      <header className="flex items-center gap-3 border-b border-border/60 bg-background px-4 py-3">
        <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-medium" title={file.name}>
            {file.name}
          </h1>
          {details && <p className="truncate text-xs text-muted-foreground">{details}</p>}
        </div>
        {allowDownload && (
          <Button asChild size="sm">
            {/* The server names the file (Content-Disposition): `download` does nothing across origins. */}
            <a href={api.contentUrl(token, access, true)} rel="noreferrer">
              <Download />
              {tp.download}
            </a>
          </Button>
        )}
      </header>
      <main className="flex min-h-0 flex-1 items-center justify-center p-4">
        <Preview kind={kind} file={file} src={api.contentUrl(token, access)} allowDownload={allowDownload} />
      </main>
    </div>
  );
}

export default function DriveSharePage() {
  const { t } = useI18n();
  const tp = t.welddrive.publicPage;
  const { token = '' } = useParams({ strict: false });
  const [access, setAccess] = useState<string | null>(() => readAccess(token));
  const { data: view, isLoading, error } = useDrivePublicLinkView(token, access);
  const framed = useMemo(() => isFramed(), []);
  useQuietPage(view?.file?.name ?? tp.title);

  // An access token the link no longer takes (a new password, or it ran out): ask again.
  const stale = !!access && !!view && view.needsPassword && !view.file;
  useEffect(() => {
    if (stale) {
      storeAccess(token, null);
      setAccess(null);
    }
  }, [stale, token]);

  // Shown inside another site: show nothing of the file (no clickjacking, no password form in a frame).
  if (framed) {
    return (
      <Problem
        title={tp.framedTitle}
        description={tp.framedDescription}
        action={
          <Button asChild size="sm" variant="outline">
            <a href={window.location.pathname} target="_blank" rel="noopener noreferrer">
              <ExternalLink />
              {tp.openInTab}
            </a>
          </Button>
        }
      />
    );
  }
  if (isLoading) return <ShareDriveSkeleton />;
  if (error || !view) {
    if (error instanceof DrivePublicLinkError && error.isRateLimited) return <Problem title={tp.rateLimitedTitle} description={tp.rateLimitedDescription} />;
    if (error instanceof DrivePublicLinkError && error.isExpired) return <Problem title={tp.expiredTitle} description={tp.expiredDescription} />;
    if (!error || (error instanceof DrivePublicLinkError && error.isNotFound)) return <Problem title={tp.notFoundTitle} description={tp.notFoundDescription} />;
    return <Problem title={tp.failedTitle} description={tp.failedDescription} />;
  }
  if (!view.file) {
    return (
      <PasswordForm
        token={token}
        onUnlocked={(next) => {
          storeAccess(token, next);
          setAccess(next);
        }}
      />
    );
  }
  return <FileView token={token} access={access} file={view.file} allowDownload={view.allowDownload} expiresAt={view.expiresAt} />;
}
