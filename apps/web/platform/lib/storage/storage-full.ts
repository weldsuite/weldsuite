import { isApiError } from '@weldsuite/api-client/client';

/**
 * Why the server refused an upload to a workspace whose storage is full (402
 * `STORAGE_FULL`, `rust/crates/core-domain/src/storage_quota.rs`), in the
 * user's language; `undefined` for any other failure.
 */
export function storageFullMessage(error: unknown): string | undefined {
  return isApiError(error) && error.status === 402 && error.code === 'STORAGE_FULL' ? error.message : undefined;
}
