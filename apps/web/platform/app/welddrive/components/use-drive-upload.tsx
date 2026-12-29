import { useCallback } from 'react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client/client';
import { sanitizeDriveName } from '@weldsuite/core-api-client/schemas/files';
import { DRIVE_MAX_FILE_BYTES } from '@weldsuite/core-api-client/schemas/storage';
import { getLocale } from '@weldsuite/i18n';
import { Progress } from '@weldsuite/ui/components/progress';
import { useCreateDriveFile, useCreateDriveFolder } from '@/hooks/queries/use-drive-queries';
import { useFileUpload } from '@/hooks/use-file-upload';
import { useAuth } from '@/lib/auth';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { plural } from '@/lib/i18n/plural';
import { formatFileSize } from './drive-file-card';

function guessFileType(mimeType: string): string {
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType.startsWith('video/')) return 'video';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType.includes('spreadsheet') || mimeType.includes('excel') || mimeType.includes('csv')) return 'spreadsheet';
  if (mimeType.includes('presentation') || mimeType.includes('powerpoint')) return 'presentation';
  if (mimeType.includes('document') || mimeType.includes('word')) return 'document';
  if (mimeType.includes('zip') || mimeType.includes('rar') || mimeType.includes('tar')) return 'archive';
  return 'file';
}

/** The folders a file of a chosen folder is in, outermost first (`Photos/2026/a.jpg`: Photos, 2026); none for a file chosen by itself. */
function folderPath(file: File): string[] {
  return (file.webkitRelativePath || '').split('/').slice(0, -1).filter(Boolean);
}

/** The browser's own "Leave site?" question, while a file is on its way. */
function askBeforeLeaving(event: BeforeUnloadEvent) {
  event.preventDefault();
}

interface UploadProgressProps {
  name: string;
  /** 0 to 100. */
  percent: number;
  label: string;
  /** Shown instead of the percentage, e.g. while the connection is lost. */
  notice?: string;
}

/** How far the current file is, inside the upload toast. */
function UploadProgress({ name, percent, label, notice }: Readonly<UploadProgressProps>) {
  const share = new Intl.NumberFormat(getIntlLocale(getLocale()), { style: 'percent' }).format(percent / 100);
  return (
    <div className="mt-1 w-56 space-y-1.5">
      {/* The toast region announces every change of its text: the bar says how far it is on request. */}
      <div className="flex justify-between gap-3" aria-hidden>
        <span className="truncate">{name}</span>
        <span className="tabular-nums">{share}</span>
      </div>
      <Progress value={percent} aria-label={label} className="h-1.5" />
      {notice && <p>{notice}</p>}
    </div>
  );
}

/**
 * Uploads files into the open Drive folder, or the one given, one after
 * another, under one toast that shows how far they are and can cancel them. A
 * chosen folder is made there first, with the folders inside it. A
 * file that was interrupted goes on where it stopped when it is chosen again
 * within a week.
 */
export function useDriveUpload(
  openFolderId: string | null,
): (files: File[], folderId?: string | null) => Promise<void> {
  const { t } = useI18n();
  const { userId, orgId } = useAuth();
  const { mutateAsync: createFile } = useCreateDriveFile();
  const { mutateAsync: createFolder } = useCreateDriveFolder();
  const { uploadFile, forgetUpload, canResume } = useFileUpload({
    folder: 'drive',
    resumeScope: `${orgId ?? ''}/${userId ?? ''}`,
  });

  return useCallback(
    async (chosen: File[], folderId: string | null = openFolderId) => {
      const texts = t.welddrive.toasts;
      const files = chosen.filter((file) => file.size <= DRIVE_MAX_FILE_BYTES);
      for (const file of chosen) {
        if (files.includes(file)) continue;
        toast.error(
          texts.fileTooLarge.replace('{name}', file.name).replace('{size}', formatFileSize(DRIVE_MAX_FILE_BYTES)),
        );
      }
      if (files.length === 0) return;
      const count = (n: number, one: string, other: string) => plural(n, { one, other }, getLocale());
      const cancelling = new AbortController();
      const { signal } = cancelling;
      const toastId = toast.loading(count(files.length, texts.uploadingOne, texts.uploadingMany));
      const show = (file: File, percent: number, notice?: string) => {
        if (signal.aborted) return;
        toast.loading(count(files.length, texts.uploadingOne, texts.uploadingMany), {
          id: toastId,
          description: (
            <UploadProgress
              name={file.name}
              percent={percent}
              label={texts.uploadProgress.replace('{name}', file.name)}
              notice={notice}
            />
          ),
          cancel: { label: t.common.actions.cancel, onClick: () => cancelling.abort() },
        });
      };

      // The folders of a chosen folder, each made once, before its first file goes up.
      const made = new Map<string, Promise<string | null>>();
      const folderFor = (path: string[]): Promise<string | null> => {
        if (path.length === 0) return Promise.resolve(folderId);
        const key = path.join('/');
        let folder = made.get(key);
        if (!folder) {
          folder = folderFor(path.slice(0, -1)).then(async (parentId) => {
            const { data } = await createFolder({
              name: sanitizeDriveName(path.at(-1)!),
              parentId: parentId || undefined,
            });
            return data.id;
          });
          made.set(key, folder);
        }
        return folder;
      };

      const upload = async (file: File): Promise<boolean> => {
        const path = folderPath(file);
        let targetId = folderId;
        if (path.length > 0) {
          try {
            targetId = await folderFor(path);
          } catch {
            // One notice, however many files were to go in it. They are not put loose somewhere else.
            toast.error(t.welddrive.createFolder.failed, { id: 'folder-failed' });
            return false;
          }
          if (signal.aborted) return false;
        }
        let percent = 0;
        let storageFull: string | undefined;
        show(file, percent);
        const result = await uploadFile(file, {
          signal,
          onSent: (share) => {
            const next = Math.floor(share * 100);
            if (next === percent) return;
            percent = next;
            show(file, percent);
          },
          onStorageFull: (message) => {
            storageFull = message;
          },
          onWaiting: (waiting) => show(file, percent, waiting ? texts.uploadWaiting : undefined),
        });
        if (signal.aborted) return false;
        if (storageFull) {
          // One notice, however many files don't fit.
          toast.error(storageFull, { id: 'storage-full' });
          return false;
        }
        if (!result) {
          const text = canResume(file) ? texts.uploadInterrupted : texts.uploadFailed;
          toast.error(text.replace('{name}', file.name));
          return false;
        }
        try {
          await createFile({
            fileName: result.fileName || file.name,
            originalName: file.name,
            mimeType: result.mimeType || file.type,
            fileSize: result.fileSize || file.size,
            fileType: guessFileType(file.type),
            storagePath: result.fileKey || '',
            fileKey: result.fileKey,
            url: result.url,
            folderId: targetId || undefined,
          });
          forgetUpload(file);
          return true;
        } catch (error) {
          // Refused, so no file was made: choosing it again needn't send it again.
          if (!isApiError(error) || error.status >= 500) forgetUpload(file);
          toast.error(texts.uploadFailed.replace('{name}', file.name));
          return false;
        }
      };

      let uploaded = 0;
      globalThis.addEventListener('beforeunload', askBeforeLeaving);
      try {
        for (const file of files) {
          if (signal.aborted) break;
          if (await upload(file)) uploaded += 1;
        }
      } finally {
        globalThis.removeEventListener('beforeunload', askBeforeLeaving);
      }

      // A toast that is updated keeps what it isn't told to drop. Cancel has
      // closed this one already, so what follows needs one of its own.
      const done = signal.aborted ? undefined : { id: toastId, description: undefined, cancel: undefined };
      if (uploaded > 0) {
        toast.success(count(uploaded, texts.uploadedOne, texts.uploadedMany), done);
      } else if (signal.aborted) {
        toast.info(texts.uploadCancelled, done);
      } else {
        toast.dismiss(toastId);
      }
    },
    [uploadFile, forgetUpload, canResume, createFile, createFolder, openFolderId, t],
  );
}
