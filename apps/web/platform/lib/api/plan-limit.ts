import { isApiError } from '@weldsuite/api-client';

/**
 * The API's own words when the plan has no room for one more (403
 * `PLAN_LIMIT_REACHED`: a mail address, a shared mailbox, an API key, an
 * active workflow, …),
 * translated by the server; `null` for any other failure.
 */
export function planLimitMessage(err: unknown): string | null {
  if (!isApiError(err) || err.status !== 403) return null;
  const { error } = (err.body ?? {}) as { error?: { code?: string; message?: string } };
  return error?.code === 'PLAN_LIMIT_REACHED' ? (error.message ?? null) : null;
}
