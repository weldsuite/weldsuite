
import { useState, useCallback } from 'react';
import { isApiError } from '@weldsuite/api-client/client';
import type { ConfirmUploadResponse, GenerateUploadUrlResponse } from '@weldsuite/core-api-client/schemas/storage';
import { useAppApi } from '@/lib/api/use-app-api';
import {
  UploadGoneError,
  forgetUploadRecord,
  readUploadRecord,
  retrying,
  sendPieces,
  uploadRecordKey,
  uploadedPartsOf,
  withUploadLock,
  writeUploadRecord,
  type SendOptions,
  type StartedUpload,
} from '@/lib/storage/resumable-upload';
import { storageFullMessage } from '@/lib/storage/storage-full';

interface UploadedFile {
  id: string;
  fileName: string;
  fileKey: string;
  fileSize: number;
  mimeType: string;
  url: string;
  isPublic: boolean;
  /** `private`: served by app-api `/api/storage/private/*` to workspace members only. */
  bucket?: 'public' | 'private';
}

export interface UseFileUploadOptions {
  folder?: string;
  entityType?: string;
  entityId?: string;
  isPublic?: boolean;
  maxFileSize?: number; // in bytes
  allowedTypes?: string[];
  onProgress?: (progress: number, fileName: string) => void;
  onSuccess?: (file: UploadedFile) => void;
  onError?: (error: string, fileName: string) => void;
  /**
   * Send large files in pieces that survive an interruption: choosing the
   * same file again within a week goes on where it stopped. Names whose
   * uploads they are (workspace and person). Only for the folders `drive` and
   * `photos`.
   */
  resumeScope?: string;
}

/** What one upload tells its caller while it runs, and how it is cancelled. */
export type UploadCallOptions = Pick<SendOptions, 'signal' | 'onWaiting'> & {
  /** The share of the file that arrived, 0 to 1. */
  onSent?: (share: number) => void;
  /** The workspace's storage is full; `message` says so in the user's language. */
  onStorageFull?: (message: string) => void;
};

export interface UseFileUploadReturn {
  /** Null when it failed or was cancelled. */
  uploadFile: (file: File, call?: UploadCallOptions) => Promise<UploadedFile | null>;
  /** With `resumeScope`: the uploaded file is in use, so choosing it again uploads it anew. */
  forgetUpload: (file: File) => void;
  /** With `resumeScope`: whether choosing this file again goes on with an unfinished upload. */
  canResume: (file: File) => boolean;
  uploadMultiple: (files: File[]) => Promise<UploadedFile[]>;
  isUploading: boolean;
  progress: number;
  currentFileName: string | null;
  error: string | null;
  clearError: () => void;
}

export function useFileUpload(options: UseFileUploadOptions = {}): UseFileUploadReturn {
  const {
    folder,
    entityType,
    entityId,
    isPublic = false,
    maxFileSize,
    allowedTypes,
    onProgress,
    onSuccess,
    onError,
    resumeScope,
  } = options;

  const [isUploading, setIsUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [currentFileName, setCurrentFileName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { storage } = useAppApi();

  const clearError = useCallback(() => setError(null), []);

  const uploadFile = useCallback(
    async (file: File, call: UploadCallOptions = {}): Promise<UploadedFile | null> => {
      setError(null);
      setIsUploading(true);
      setProgress(0);
      setCurrentFileName(file.name);
      // The browser knows no type for some files (`.sketch`, `.heic`, no extension at all) and says '',
      // which the server refuses. The upload itself must send the type it was announced with.
      const contentType = file.type || 'application/octet-stream';

      try {
        // Validate file type if restrictions specified
        if (allowedTypes && !allowedTypes.includes(file.type)) {
          const errorMsg = `File type ${file.type} is not allowed`;
          setError(errorMsg);
          onError?.(errorMsg, file.name);
          return null;
        }

        // Validate file size if max specified
        if (maxFileSize && file.size > maxFileSize) {
          const errorMsg = `File size exceeds maximum of ${formatBytes(maxFileSize)}`;
          setError(errorMsg);
          onError?.(errorMsg, file.name);
          return null;
        }

        setProgress(10);
        onProgress?.(10, file.name);

        const start = async (resumable: boolean) => {
          const started = await storage.generateUploadUrl({
            fileName: file.name,
            contentType,
            fileSize: file.size,
            folder,
            entityType,
            entityId,
            isPublic,
            ...(resumable && { resumable }),
          });
          if (!started.success || !started.uploadUrl || !started.uploadToken || !started.fileKey) {
            throw new Error('Failed to generate upload URL');
          }
          setProgress(20);
          onProgress?.(20, file.name);
          return started;
        };
        const sending = (share: number) => {
          // 20-90% of the progress is the upload itself.
          const mappedProgress = 20 + Math.round(share * 70);
          setProgress(mappedProgress);
          onProgress?.(mappedProgress, file.name);
          call.onSent?.(share);
        };
        const sendWhole = async (started: GenerateUploadUrlResponse) => {
          const etag = await uploadToPresignedUrl(started.uploadUrl, file, contentType, sending, call.signal);
          setProgress(90);
          onProgress?.(90, file.name);
          return storage.confirmUpload({ uploadToken: started.uploadToken, fileKey: started.fileKey, etag });
        };

        const inPieces = resumeScope !== undefined && file.size > RESUMABLE_FROM_BYTES;
        const confirmResult = inPieces
          ? await uploadResumable(file, {
              key: uploadRecordKey(resumeScope, file),
              storage,
              start: () => start(true),
              sendWhole,
              send: { ...call, onProgress: (sent) => sending(sent / file.size) },
            })
          : await sendWhole(await start(false));

        if (!confirmResult.success || !confirmResult.file) {
          const errorMsg = 'Failed to confirm upload';
          setError(errorMsg);
          onError?.(errorMsg, file.name);
          return null;
        }

        setProgress(100);
        onProgress?.(100, file.name);

        const uploadedFile: UploadedFile = confirmResult.file;
        onSuccess?.(uploadedFile);

        return uploadedFile;
      } catch (err: unknown) {
        const errorMsg = (err as Error)?.message || 'Upload failed';
        const storageFull = storageFullMessage(err);
        if (storageFull) call.onStorageFull?.(storageFull);
        setError(errorMsg);
        onError?.(errorMsg, file.name);
        return null;
      } finally {
        setIsUploading(false);
        setCurrentFileName(null);
      }
    },
    [folder, entityType, entityId, isPublic, maxFileSize, allowedTypes, onProgress, onSuccess, onError, resumeScope, storage]
  );

  const forgetUpload = useCallback(
    (file: File) => {
      if (resumeScope !== undefined) forgetUploadRecord(uploadRecordKey(resumeScope, file));
    },
    [resumeScope]
  );

  const canResume = useCallback(
    (file: File) => resumeScope !== undefined && readUploadRecord(uploadRecordKey(resumeScope, file)) !== null,
    [resumeScope]
  );

  const uploadMultiple = useCallback(
    async (files: File[]): Promise<UploadedFile[]> => {
      const results: UploadedFile[] = [];

      for (const file of files) {
        const result = await uploadFile(file);
        if (result) {
          results.push(result);
        }
      }

      return results;
    },
    [uploadFile]
  );

  return {
    uploadFile,
    forgetUpload,
    canResume,
    uploadMultiple,
    isUploading,
    progress,
    currentFileName,
    error,
    clearError,
  };
}

/** Up to one piece there is nothing to go on with: the single PUT does. */
const RESUMABLE_FROM_BYTES = 8 * 1024 * 1024;

interface ResumableUpload {
  /** Where this upload is remembered. */
  key: string;
  storage: ReturnType<typeof useAppApi>['storage'];
  start: () => Promise<GenerateUploadUrlResponse>;
  /** For a server that answers without a piece size. */
  sendWhole: (started: GenerateUploadUrlResponse) => Promise<ConfirmUploadResponse>;
  send: SendOptions;
}

/**
 * Uploads in pieces: goes on with an unfinished upload of the same file, or
 * starts one. The upload stays remembered until `forgetUpload`, so it isn't
 * lost when what follows fails. Cancelling drops it.
 */
function uploadResumable(
  file: File,
  { key, storage, start, sendWhole, send }: ResumableUpload
): Promise<ConfirmUploadResponse> {
  return withUploadLock(key, async (exclusive) => {
    let upload: StartedUpload | null = exclusive ? readUploadRecord(key) : null;
    const forget = () => {
      if (exclusive) forgetUploadRecord(key);
    };
    const partsOf = (token: string) => uploadedPartsOf(() => storage.uploadStatus(token), file, send);
    const run = async (): Promise<ConfirmUploadResponse> => {
      let arrived: number[] = [];
      if (upload) {
        arrived = await partsOf(upload.uploadToken);
      } else {
        const started = await retrying(start, send);
        const { chunkSize, expiresAt } = started;
        if (!chunkSize || !expiresAt) return sendWhole(started);
        const { uploadUrl, uploadToken, fileKey } = started;
        upload = { uploadUrl, uploadToken, fileKey, chunkSize, expiresAt };
        if (exclusive) writeUploadRecord(key, upload);
      }
      const { uploadToken, fileKey } = upload;
      const confirm = () => retrying(() => storage.confirmUpload({ uploadToken, fileKey }), send);
      await sendPieces(file, upload, arrived, send);
      try {
        return await confirm();
      } catch (error) {
        // 409: a piece is missing after all. Ask which, and send it.
        if (!isApiError(error) || error.status !== 409) throw error;
        await sendPieces(file, upload, await partsOf(uploadToken), send);
        return confirm();
      }
    };
    try {
      return await run();
    } catch (error) {
      const abandoned = upload as StartedUpload | null;
      if (send.signal?.aborted && abandoned) {
        forget();
        // Best effort: what stays behind is deleted when the upload expires.
        void storage.cancelUpload(abandoned.uploadToken).catch(() => undefined);
      }
      if (!(error instanceof UploadGoneError)) throw error;
      forget();
      upload = null;
      return run();
    }
  });
}

// Helper: Upload file to presigned URL with progress tracking
async function uploadToPresignedUrl(
  url: string,
  file: File,
  contentType: string,
  onProgress?: (share: number) => void,
  signal?: AbortSignal
): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(event.loaded / event.total);
      }
    });

    xhr.addEventListener('load', () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        // Get ETag from response headers
        const etag = xhr.getResponseHeader('ETag');
        resolve(etag || undefined);
      } else {
        reject(new Error(uploadErrorMessage(xhr) ?? `Upload failed with status ${xhr.status}`));
      }
    });

    xhr.addEventListener('error', () => {
      reject(new Error('Upload failed'));
    });

    xhr.addEventListener('abort', () => {
      reject(new Error('Upload aborted'));
    });

    signal?.throwIfAborted();
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.open('PUT', url);
    xhr.setRequestHeader('Content-Type', contentType);
    xhr.send(file);
  });
}

// Helper: the upload route's own reason (`{ error: "…" }`, or
// `{ error: { message } }`), so a refusal such as "Storage is not configured"
// reaches the user instead of a bare status code.
export function uploadErrorMessage(xhr: Pick<XMLHttpRequest, 'responseText'>): string | undefined {
  try {
    const body = JSON.parse(xhr.responseText) as { error?: unknown };
    if (typeof body.error === 'string' && body.error) return body.error;
    if (body.error && typeof body.error === 'object') {
      const message = (body.error as { message?: unknown }).message;
      if (typeof message === 'string' && message) return message;
    }
  } catch {
    // Not JSON: no reason to show.
  }
  return undefined;
}

// Helper: Format bytes to human readable
function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 Bytes';
  const k = 1024;
  const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${Number.parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}
