import type { MailAttachmentRef } from './upload-attachments';

/** A file of an opened draft: it is in the workspace's storage already. */
export interface StoredComposeFile {
  name: string;
  type: string;
  size: number;
  fileKey: string;
}

/** A file on a mail being written: just picked, or kept with its draft. */
export type ComposeFile = File | StoredComposeFile;

export function isStoredFile(file: ComposeFile): file is StoredComposeFile {
  return 'fileKey' in file;
}

/** Tells files apart: the same one picked twice has the same key. */
export function composeFileKey(file: ComposeFile): string {
  return isStoredFile(file) ? file.fileKey : `${file.name}:${file.size}:${file.lastModified}`;
}

/**
 * What a draft keeps of a file in `attachmentIds`: its storage key, with the
 * file's own name, type and size as a query. `draft_file` in
 * `rust/crates/mail-domain/src/uploads.rs` reads it too.
 */
export function draftAttachmentId(ref: MailAttachmentRef): string {
  const query = new URLSearchParams({ name: ref.filename, type: ref.contentType, size: String(ref.size) });
  return `${ref.fileKey}?${query.toString()}`;
}

function parseDraftAttachmentId(id: string): StoredComposeFile | null {
  const at = id.lastIndexOf('?');
  if (at <= 0) return null;
  const query = new URLSearchParams(id.slice(at + 1));
  const name = query.get('name');
  const size = Number(query.get('size') ?? Number.NaN);
  if (!name || !Number.isFinite(size)) return null;
  return { name, type: query.get('type') || 'application/octet-stream', size, fileKey: id.slice(0, at) };
}

/** A draft's files, and the ids compose can't show (uploads made through the API), which stay on the draft. */
export function filesOfDraft(attachmentIds: string[] | null | undefined): { files: StoredComposeFile[]; otherIds: string[] } {
  const files: StoredComposeFile[] = [];
  const otherIds: string[] = [];
  for (const id of attachmentIds ?? []) {
    const file = parseDraftAttachmentId(id);
    if (file) files.push(file);
    else otherIds.push(id);
  }
  return { files, otherIds };
}
