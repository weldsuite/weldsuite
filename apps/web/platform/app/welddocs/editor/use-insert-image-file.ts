import { toast } from 'sonner';
import { usePreviewMode } from '@/contexts/preview-mode-context';
import { useFileUpload } from '@/hooks/use-file-upload';
import { useI18n } from '@/lib/i18n/provider';
import type { DocController } from './model/doc-controller';
import { fileToDataUrl, insertImage } from './model/image-actions';
import { pdfPicture } from './model/pdf-picture';

/** Largest image a document takes (bigger ones belong in WeldDrive as files). */
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml'];

/**
 * Puts image files in the document at the caret, one after another: uploaded
 * to WeldDrive storage in a workspace, kept inside the document in the
 * signed-out preview and in a document written for a PDF. Says what went wrong itself; true when all are in.
 */
export function useInsertImageFile(controller: DocController) {
  const { t } = useI18n();
  const ti = t.welddocs.image;
  const preview = usePreviewMode();
  const { uploadFile } = useFileUpload({ folder: 'welddocs', maxFileSize: MAX_IMAGE_BYTES, allowedTypes: IMAGE_TYPES });

  const insertOne = async (file: File): Promise<string | null> => {
    if (!IMAGE_TYPES.includes(file.type) || file.size > MAX_IMAGE_BYTES) return ti.unsupported;
    if (controller.forPdf) {
      const picture = await pdfPicture(file).catch(() => null);
      return picture && (await insertImage(controller, picture.src, { size: picture })) ? null : ti.failed;
    }
    const src = preview ? await fileToDataUrl(file).catch(() => null) : (await uploadFile(file).catch(() => null))?.url;
    return src && (await insertImage(controller, src)) ? null : ti.failed;
  };

  return async (files: readonly File[]): Promise<boolean> => {
    if (controller.readOnly) return false;
    const progress = toast.loading(ti.uploading);
    let done = true;
    for (const file of files) {
      const problem = await insertOne(file);
      if (!problem) continue;
      done = false;
      toast.error(problem);
    }
    toast.dismiss(progress);
    return done;
  };
}
