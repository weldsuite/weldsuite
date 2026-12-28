import { isApiError } from '@weldsuite/api-client';

/** Whether the server answered that the record does not exist, as opposed to a request that failed. */
export function isNotFoundError(error: unknown): boolean {
  return isApiError(error) && error.status === 404;
}
