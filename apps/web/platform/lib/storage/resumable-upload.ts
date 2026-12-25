/**
 * Sending a WeldDrive file in pieces, so an upload survives a lost connection,
 * a reload or a closed browser (`rust/modules/core-files/src/storage/resumable.rs`
 * is the other side).
 *
 * What is remembered of an unfinished upload is its token, in localStorage,
 * under the file's name, size and date. The browser can't open the file again
 * by itself: choosing the same file within a week continues where it stopped.
 */
import { isApiError } from '@weldsuite/api-client/client';
import type { UploadStatus } from '@weldsuite/core-api-client/schemas/storage';

/** An upload that was started and can go on. */
export interface StartedUpload {
  uploadUrl: string;
  uploadToken: string;
  fileKey: string;
  chunkSize: number;
  /** Unix milliseconds. */
  expiresAt: number;
}

/** The server no longer has this upload: it has to start over. */
export class UploadGoneError extends Error {
  constructor() {
    super('The upload has expired');
    this.name = 'UploadGoneError';
  }
}

export interface SendOptions {
  signal?: AbortSignal;
  /** The bytes that arrived so far, of `file.size`. */
  onProgress?: (sent: number) => void;
  /** True while the connection is lost, false once the upload goes on. */
  onWaiting?: (waiting: boolean) => void;
  /** Overridden by tests. */
  sendPiece?: SendPiece;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/** Sends one piece and answers the HTTP status; rejects when there was no answer. */
export type SendPiece = (
  url: string,
  bytes: ArrayBuffer,
  options: { signal?: AbortSignal; onProgress: (sent: number) => void },
) => Promise<number>;

/** Failures in a row, with the connection up, before an upload gives up. It can still go on later. */
const MAX_FAILURES = 20;
const MAX_DELAY_MS = 30_000;
/** A piece that sends nothing for this long is sent again. */
const STALLED_MS = 60_000;

// ── Remembering unfinished uploads ─────────────────────────────────────────

const RECORD_PREFIX = 'weldsuite:upload:';

/** What makes a file "the same file" when it is chosen again. */
export function uploadRecordKey(scope: string, file: File): string {
  const path = file.webkitRelativePath || file.name;
  return `${RECORD_PREFIX}${JSON.stringify([scope, path, file.size, file.lastModified])}`;
}

/** The unfinished upload of this file, when it can still go on. */
export function readUploadRecord(key: string, now = Date.now()): StartedUpload | null {
  try {
    const record = JSON.parse(localStorage.getItem(key) ?? 'null') as StartedUpload | null;
    return record && record.expiresAt > now ? record : null;
  } catch {
    return null;
  }
}

/** Remembers an upload, and forgets the ones that expired. */
export function writeUploadRecord(key: string, upload: StartedUpload, now = Date.now()): void {
  try {
    const expired = Object.keys(localStorage).filter(
      (other) => other.startsWith(RECORD_PREFIX) && !readUploadRecord(other, now),
    );
    for (const other of expired) localStorage.removeItem(other);
    localStorage.setItem(key, JSON.stringify(upload));
  } catch {
    // Storage is full or blocked: the upload works, it just can't go on after a reload.
  }
}

export function forgetUploadRecord(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Blocked storage holds no records.
  }
}

/**
 * Runs `upload` as the only one of this file. `exclusive` is false when the
 * same file is already uploading here or in another tab: that upload has to
 * keep its record to itself, or both would end in the same stored file.
 */
export async function withUploadLock<T>(key: string, upload: (exclusive: boolean) => Promise<T>): Promise<T> {
  // Only pages on https (or localhost) have Web Locks.
  if (!('locks' in navigator)) return upload(true);
  return navigator.locks.request(key, { ifAvailable: true }, (lock) => upload(lock !== null));
}

// ── Sending ────────────────────────────────────────────────────────────────

/** How long to wait before attempt `failures + 1`: 1, 2, 4 … 30 seconds. */
function retryDelay(failures: number): number {
  if (!navigator.onLine) return MAX_DELAY_MS;
  return Math.min(1000 * 2 ** (failures - 1), MAX_DELAY_MS);
}

/** Waits `ms`, or shorter when the browser finds its connection back. */
function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  const listeners = new AbortController();
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    listeners.signal.addEventListener('abort', () => clearTimeout(timer));
    globalThis.addEventListener('online', () => resolve(), { signal: listeners.signal });
    signal?.addEventListener('abort', () => resolve(), { signal: listeners.signal });
  }).finally(() => listeners.abort());
}

/** Whether an answer of the server says to try again later. */
function isTemporary(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * Calls `attempt` until it works. A lost connection and a server that is
 * briefly away are waited out; any other refusal is thrown.
 */
export async function retrying<T>(attempt: () => Promise<T>, options: SendOptions = {}): Promise<T> {
  const { signal, onWaiting, wait = waitForRetry } = options;
  let failures = 0;
  for (;;) {
    signal?.throwIfAborted();
    try {
      const result = await attempt();
      if (failures > 0) onWaiting?.(false);
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      const refused = isApiError(error) && !isTemporary(error.status);
      if (refused || error instanceof UploadGoneError || error instanceof UnreadableFileError) throw error;
      // Being offline can last; only failures with a connection count.
      if (navigator.onLine || failures === 0) failures += 1;
      if (failures > MAX_FAILURES) throw error;
      onWaiting?.(true);
      await wait(retryDelay(failures), signal);
    }
  }
}

/** The file was moved, deleted or changed on disk while it was uploading. */
class UnreadableFileError extends Error {
  constructor(cause: unknown) {
    super('The file can no longer be read', { cause });
    this.name = 'UnreadableFileError';
  }
}

/** Sends every piece of `file` that is not in `uploadedParts`, one at a time. */
export async function sendPieces(
  file: File,
  upload: StartedUpload,
  uploadedParts: readonly number[],
  options: SendOptions = {},
): Promise<void> {
  const { signal, onProgress, sendPiece = putPiece } = options;
  const arrived = new Set(uploadedParts);
  const count = Math.ceil(file.size / upload.chunkSize);
  const lengthOf = (number: number) =>
    Math.min(upload.chunkSize, file.size - (number - 1) * upload.chunkSize);
  let sent = 0;
  for (const number of arrived) sent += lengthOf(number);
  onProgress?.(sent);

  for (let number = 1; number <= count; number += 1) {
    if (arrived.has(number)) continue;
    const start = (number - 1) * upload.chunkSize;
    const length = lengthOf(number);
    // Read here and not by the request, which can't tell a file that changed
    // from a lost connection.
    const bytes = await file
      .slice(start, start + length)
      .arrayBuffer()
      .catch((error: unknown) => {
        throw new UnreadableFileError(error);
      });
    const before = sent;
    const confirmed = await retrying(async () => {
      const status = await sendPiece(`${upload.uploadUrl}/parts/${number}`, bytes, {
        signal,
        onProgress: (partial) => onProgress?.(before + Math.min(partial, length)),
      });
      if (status >= 200 && status < 300) return false;
      // Another tab finished this upload: nothing left to send.
      if (status === 409) return true;
      if (isTemporary(status)) throw new Error(`Upload failed with status ${status}`);
      throw new UploadGoneError();
    }, options);
    if (confirmed) return;
    sent += length;
    onProgress?.(sent);
  }
}

/** The pieces that arrived; `UploadGoneError` when the server forgot the upload. */
export async function uploadedPartsOf(
  readStatus: () => Promise<UploadStatus>,
  file: File,
  options: SendOptions = {},
): Promise<number[]> {
  try {
    const status = await retrying(readStatus, options);
    if (status.fileSize !== file.size) throw new UploadGoneError();
    return status.uploadedParts;
  } catch (error) {
    if (isApiError(error) && !isTemporary(error.status)) throw new UploadGoneError();
    throw error;
  }
}

/** XHR, because `fetch` doesn't report how much of a body was sent. */
const putPiece: SendPiece = (url, bytes, { signal, onProgress }) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const listeners = new AbortController();
    let stalled: ReturnType<typeof setTimeout>;
    const watch = () => {
      clearTimeout(stalled);
      stalled = setTimeout(() => xhr.abort(), STALLED_MS);
    };
    xhr.upload.addEventListener('progress', (event) => {
      watch();
      onProgress(event.loaded);
    });
    xhr.addEventListener('load', () => resolve(xhr.status));
    xhr.addEventListener('error', () => reject(new Error('The connection was lost')));
    xhr.addEventListener('abort', () => reject(new Error('The upload was interrupted')));
    xhr.addEventListener('loadend', () => {
      clearTimeout(stalled);
      listeners.abort();
    });
    signal?.addEventListener('abort', () => xhr.abort(), { signal: listeners.signal });
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    watch();
    xhr.send(bytes);
  });
