import { isApiError } from '@weldsuite/api-client';

/**
 * The server answered that a record is not there, or not for this person.
 * Anything else that fails (a 503, no connection) says nothing about the
 * record: show that loading failed, with a way to try again.
 */
export function isGoneError(error: unknown): boolean {
  return isApiError(error) && (error.status === 403 || error.status === 404 || error.status === 410);
}
