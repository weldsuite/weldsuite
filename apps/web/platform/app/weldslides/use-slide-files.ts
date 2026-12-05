/**
 * Files in the UI: storing an imported file's media, what an import says when
 * it is done or fails, the download as .pptx, and opening a WeldDrive .pptx
 * as a new deck.
 */

import { useCallback } from 'react';
import { toast } from 'sonner';
import { useNavigate } from '@tanstack/react-router';
import { useCan } from '@weldsuite/permissions/react';
import { PPTX_MIME, writePptx, type PptxImportWarning, type Presentation } from '@weldsuite/slides-engine';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useFileUpload } from '@/hooks/use-file-upload';
import { useIsAppInstalled } from '@/hooks/use-is-app-installed';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n/provider';
import { canImportName, driveBytes, driveSource, importFailure, mediaFetcher, type StoreMedia } from './files';
import { useDeckMutations } from './store/use-slide-store';

type I18n = ReturnType<typeof useI18n>;

const MAX_MEDIA_BYTES = 100 * 1024 * 1024;

/** Where an imported file's media go: WeldDrive storage in a workspace; the signed-out preview leaves them out. */
export function useStoreMedia(): StoreMedia | undefined {
  const preview = usePreviewMode();
  const { uploadFile } = useFileUpload({ folder: 'weldslides', maxFileSize: MAX_MEDIA_BYTES });
  const store = useCallback<StoreMedia>(
    async (media) => {
      const uploaded = await uploadFile(new File([media.bytes as BlobPart], media.name, { type: media.mime }));
      return uploaded ? driveSource(uploaded.id) : null;
    },
    [uploadFile],
  );
  return preview ? undefined : store;
}

/** "Imported X", saying what the file had that the deck does not. */
export function announceImport(name: string, warnings: PptxImportWarning[], { t, format }: Pick<I18n, 't' | 'format'>): void {
  const tf = t.weldslides.files;
  const list = warnings.map((w) => tf.warnings[w] ?? w).join(', ');
  if (list) toast.warning(format(tf.imported, { name }), { description: format(tf.leftOut, { list }) });
  else toast.success(format(tf.imported, { name }));
}

export function announceImportFailure(err: unknown, name: string, { t, format }: Pick<I18n, 't' | 'format'>): void {
  const tf = t.weldslides.files;
  const reasons = { too_large: tf.tooLarge, not_pptx: tf.notPptx, corrupt: tf.corrupt, unsupported: tf.unsupported, encrypted: tf.encrypted };
  const reason = importFailure(err);
  toast.error(format(t.weldslides.home.importFailed, { name }), reason ? { description: reasons[reason] } : undefined);
}

function saveBlob(bytes: Uint8Array, fileName: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: PPTX_MIME }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Downloads a deck as .pptx, written in the browser with its pictures. */
export function useDeckDownload(): (p: Presentation, name: string) => Promise<void> {
  const { getToken } = useAuth();
  const { t, format } = useI18n();
  return useCallback(
    async (p, name) => {
      const td = t.weldslides.download;
      const pending = toast.loading(format(td.preparing, { name }));
      try {
        const bytes = await writePptx(p, { title: name, images: mediaFetcher(() => getToken()) });
        toast.dismiss(pending);
        saveBlob(bytes, `${name.replace(/[\\/:*?"<>|]+/g, '-') || 'presentation'}.pptx`);
      } catch {
        toast.dismiss(pending);
        toast.error(format(td.failed, { name }));
      }
    },
    [format, getToken, t],
  );
}

/**
 * Makes a new deck from a WeldDrive .pptx and opens it (the file stays as it
 * is). Null where the workspace has no WeldSlides, the caller may not create
 * decks, or in the signed-out preview.
 */
export function useOpenInWeldSlides(): ((file: { id: string; name: string }) => Promise<void>) | null {
  const installed = useIsAppInstalled('weldslides');
  const canCreate = useCan('presentations:create');
  const { getToken } = useAuth();
  const navigate = useNavigate();
  const { importFile } = useDeckMutations();
  const storeMedia = useStoreMedia();
  const i18n = useI18n();
  const preview = usePreviewMode();

  const open = useCallback(
    async (file: { id: string; name: string }) => {
      const pending = toast.loading(i18n.format(i18n.t.weldslides.files.opening, { name: file.name }));
      try {
        const got = await driveBytes(file.id, () => getToken());
        if (!got) throw new Error('The file could not be read');
        const { meta, warnings } = await importFile.mutateAsync({ fileName: file.name, bytes: got.bytes, storeMedia });
        toast.dismiss(pending);
        announceImport(meta.name, warnings, i18n);
        await navigate({ to: '/weldslides/$presentationId', params: { presentationId: meta.id } });
      } catch (err) {
        toast.dismiss(pending);
        announceImportFailure(err, file.name, i18n);
      }
    },
    [getToken, i18n, importFile, navigate, storeMedia],
  );
  return installed && canCreate && !preview ? open : null;
}

/** A WeldDrive file WeldSlides can open as a new deck (a WeldSlides deck itself opens as it is). */
export function canOpenInWeldSlides(file: { name: string; source?: string; mimeType?: string | null }): boolean {
  return file.source === 'drive' && file.mimeType !== 'application/vnd.weldsuite.presentation+json' && canImportName(file.name);
}
