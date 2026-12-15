import { useCallback } from 'react';
import { useFileUpload } from '@/hooks/use-file-upload';
import { getTranslations } from '@/lib/i18n';
import {
  dataUrlToFile,
  embeddedImageSources,
  replaceImageSources,
} from '@/app/weldmail/lib/signature';

/** What a signature image may be: what every mail client shows inline. */
export const SIGNATURE_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const;
export const SIGNATURE_IMAGE_ACCEPT = SIGNATURE_IMAGE_TYPES.join(',');
/** A logo or a headshot; anything bigger makes every mail heavy. */
export const SIGNATURE_IMAGE_MAX_BYTES = 2 * 1024 * 1024;

/** A failed upload, with the message to show. */
export class SignatureImageError extends Error {}

/**
 * Uploads signature images to the workspace's public storage, so they load in
 * the recipients' mail clients without a session. Resolves with the public URL;
 * rejects with a `SignatureImageError` carrying a translated message.
 */
export function useSignatureImageUpload() {
  const messages = getTranslations('settings').weldmail.signatures.messages;
  const { uploadFile, isUploading } = useFileUpload({
    folder: 'mail/signatures',
    entityType: 'mail-signature',
    isPublic: true,
  });

  const upload = useCallback(
    async (file: File): Promise<string> => {
      if (!(SIGNATURE_IMAGE_TYPES as readonly string[]).includes(file.type)) {
        throw new SignatureImageError(messages.imageType);
      }
      if (file.size > SIGNATURE_IMAGE_MAX_BYTES) throw new SignatureImageError(messages.imageTooLarge);
      const uploaded = await uploadFile(file);
      if (!uploaded?.url) throw new SignatureImageError(messages.imageUploadFailed);
      return uploaded.url;
    },
    [uploadFile, messages],
  );

  /**
   * The signature HTML with every image embedded as a `data:` URL (pasted from
   * another mail client or a signature generator) uploaded and linked instead:
   * Gmail and Outlook don't show embedded images.
   */
  const hostEmbeddedImages = useCallback(
    async (html: string): Promise<string> => {
      const sources = embeddedImageSources(html);
      if (sources.length === 0) return html;
      const replacements = new Map<string, string>();
      for (const [index, source] of sources.entries()) {
        const file = dataUrlToFile(source, `signature-image-${index + 1}`);
        if (!file) throw new SignatureImageError(messages.imageType);
        replacements.set(source, await upload(file));
      }
      return replaceImageSources(html, replacements);
    },
    [upload, messages],
  );

  return { upload, hostEmbeddedImages, isUploading };
}
