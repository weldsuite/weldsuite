/**
 * Storage upload API factory (app-api).
 *
 * Only covers steps 1 and 3 of the 3-step upload flow — the raw R2 PUT goes
 * to the URL returned by `generateUploadUrl` and is fired directly with
 * XMLHttpRequest in `apps/web/platform/hooks/use-file-upload.ts` so the browser
 * can report progress events. That URL is token-authenticated, not Clerk —
 * intentionally not routed through this typed client. The pieces of a resumable
 * upload go the same way (`apps/web/platform/lib/storage/resumable-upload.ts`).
 */

import type { ClientApi } from '../types';
import type {
  GenerateUploadUrlInput,
  GenerateUploadUrlResponse,
  ConfirmUploadInput,
  ConfirmUploadResponse,
  UploadStatus,
} from '../schemas/storage';

export function createStorageApi(api: ClientApi) {
  return {
    generateUploadUrl(input: GenerateUploadUrlInput): Promise<GenerateUploadUrlResponse> {
      return api.post<GenerateUploadUrlResponse>('/storage/generate-upload-url', input);
    },
    confirmUpload(input: ConfirmUploadInput): Promise<ConfirmUploadResponse> {
      return api.post<ConfirmUploadResponse>('/storage/confirm-upload', input);
    },
    /** Which pieces of a resumable upload arrived. */
    uploadStatus(uploadToken: string): Promise<UploadStatus> {
      return api.get<UploadStatus>(`/storage/upload/${encodeURIComponent(uploadToken)}`);
    },
    /** Drops a resumable upload and the pieces that arrived. */
    async cancelUpload(uploadToken: string): Promise<void> {
      await api.delete(`/storage/upload/${encodeURIComponent(uploadToken)}`);
    },
  };
}
