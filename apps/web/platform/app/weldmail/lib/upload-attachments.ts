/**
 * Upload local files to R2 via the storage presign flow, then return the
 * `{ filename, fileKey }` descriptors `/send`, `/reply`, and `/forward` expect.
 *
 * Shared by the full compose page, the floating panel, and the inline
 * reply/forward box so the three surfaces stay in lockstep.
 */

import { storageFullMessage } from '@/lib/storage/storage-full';
import { isStoredFile, type ComposeFile } from './compose-file';

export const MAX_EMAIL_SIZE_BYTES = 5 * 1024 * 1024;

export interface MailAttachmentRef {
  filename: string;
  contentType: string;
  size: number;
  fileKey: string;
}

export type MailUploadClient = {
  post: <T>(path: string, data?: unknown) => Promise<T>;
};

export class MailAttachmentUploadError extends Error {
  constructor(
    public readonly filename: string,
    cause?: unknown,
  ) {
    super(`Failed to upload ${filename}`, { cause });
    this.name = 'MailAttachmentUploadError';
  }
}

/** What to tell the user about a failed upload; `failed` is the text with `{filename}` for any reason but full storage. */
export function mailUploadFailureText(error: unknown, failed: string): string {
  if (!(error instanceof MailAttachmentUploadError)) return failed.replace('{filename}', 'file');
  return storageFullMessage(error.cause) ?? failed.replace('{filename}', error.filename);
}

export function emailSizeExceedsLimit(body: string, htmlBody: string, files: ComposeFile[]): boolean {
  const bodyBytes =
    new TextEncoder().encode(body).byteLength + new TextEncoder().encode(htmlBody).byteLength;
  const attachmentBytes = files.reduce((sum, file) => sum + file.size, 0);
  return bodyBytes + attachmentBytes > MAX_EMAIL_SIZE_BYTES;
}

async function uploadFile(client: MailUploadClient, accountId: string, file: File): Promise<MailAttachmentRef> {
  const contentType = file.type || 'application/octet-stream';
  try {
    const genResp = await client.post<{
      uploadUrl: string;
      uploadToken: string;
      fileKey: string;
    }>('/storage/generate-upload-url', {
      fileName: file.name,
      contentType,
      fileSize: file.size,
      folder: 'mail-attachments',
      entityType: 'mail-attachment',
      entityId: accountId,
      isPublic: false,
    });
    const putResp = await fetch(genResp.uploadUrl, {
      method: 'PUT',
      body: file,
      headers: { 'Content-Type': contentType },
    });
    if (!putResp.ok) throw new Error(`Upload failed: ${putResp.status}`);
    return { filename: file.name, contentType, size: file.size, fileKey: genResp.fileKey };
  } catch (error) {
    throw new MailAttachmentUploadError(file.name, error);
  }
}

// Files that are in storage, or on their way: a mail's draft and the mail itself
// use the same upload, and saving the draft again doesn't upload them again.
const uploads = new WeakMap<File, Promise<MailAttachmentRef>>();

export async function uploadMailAttachments(
  client: MailUploadClient,
  accountId: string,
  files: ComposeFile[],
): Promise<MailAttachmentRef[]> {
  // The attachments of one email (capped by MAX_EMAIL_SIZE_BYTES): upload them
  // in parallel, wait for all of them so a retry never overlaps this attempt,
  // then reject with the first failing file (in the order they were picked).
  const settled = await Promise.allSettled(
    files.map(async (file): Promise<MailAttachmentRef> => {
      if (isStoredFile(file)) {
        return { filename: file.name, contentType: file.type, size: file.size, fileKey: file.fileKey };
      }
      const known = uploads.get(file);
      if (known) return known;
      const upload = uploadFile(client, accountId, file);
      uploads.set(file, upload);
      // A failed upload is tried again the next time.
      upload.catch(() => uploads.delete(file));
      return upload;
    }),
  );
  return settled.map((outcome) => {
    if (outcome.status === 'rejected') throw outcome.reason;
    return outcome.value;
  });
}
