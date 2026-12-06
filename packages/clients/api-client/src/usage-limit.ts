/**
 * A metered action past its monthly allowance. The API refuses it with a 402:
 *
 *   { error: { code: 'USAGE_LIMIT_REACHED', message, details } }
 *
 * `details` is `usageLimitReachedSchema` in `@weldsuite/app-api-client`; this
 * package leaves it unparsed. A client that can tell the user passes
 * `onUsageLimit`; the request still rejects with the `ApiError`, so the
 * caller's own error handling runs.
 */

export const USAGE_LIMIT_REACHED = 'USAGE_LIMIT_REACHED';

/** Told about a refused metered action, with the error's `details`. */
export type UsageLimitHandler = (details: unknown) => void;

/** The `details` of a `USAGE_LIMIT_REACHED` answer, or `undefined` for any other answer. */
export function usageLimitDetailsOf(status: number, body: unknown): unknown {
  if (status !== 402 || !body || typeof body !== 'object') return undefined;
  const error = (body as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return undefined;
  const { code, details } = error as { code?: unknown; details?: unknown };
  return code === USAGE_LIMIT_REACHED ? (details ?? {}) : undefined;
}

/** Calls `onUsageLimit` when `response` is a refused metered action; the response is left readable. */
export async function reportUsageLimit(response: Response, onUsageLimit?: UsageLimitHandler): Promise<void> {
  if (response.status !== 402 || !onUsageLimit) return;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  const details = usageLimitDetailsOf(response.status, body);
  if (details !== undefined) onUsageLimit(details);
}
