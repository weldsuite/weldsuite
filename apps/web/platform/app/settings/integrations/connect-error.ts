import { isApiError } from '@weldsuite/api-client';

/**
 * What a failed connect tells the user: the server's own reason when it gave
 * one (the provider is outside the EU and switched off for the workspace, the
 * install has no OAuth client for it, Google refused the code, the state ran
 * out), otherwise the page's generic message. A bare 500, a response without
 * an error code and a network failure carry nothing worth showing.
 */
export function connectErrorMessage(err: unknown, fallback: string): string {
  if (!isApiError(err) || !err.code || err.code === 'INTERNAL_ERROR') return fallback;
  const message = err.message.trim();
  return message.length > 0 ? message : fallback;
}
