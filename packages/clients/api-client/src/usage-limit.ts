/**
 * A metered action past its monthly allowance. The API refuses it with a 402:
 *
 *   { error: { code: 'USAGE_LIMIT_REACHED', message, details } }
 *
 * `details` is `usageLimitReachedSchema` in `@weldsuite/app-api-client`; this
 * package leaves it unparsed. Every client `createClientApi` makes reports the
 * refusal to the listeners `onUsageLimitReached` registered, so an app tells
 * the user in one place however many clients it builds. The request still
 * rejects with the `ApiError`, so the caller's own error handling runs.
 */

export const USAGE_LIMIT_REACHED = 'USAGE_LIMIT_REACHED';

/** Told about a refused metered action, with the error's `details`. */
export type UsageLimitListener = (details: unknown) => void;

const listeners = new Set<UsageLimitListener>();

/** Tells `listener` about every refused metered action until the returned function is called. */
export function onUsageLimitReached(listener: UsageLimitListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The `details` of a `USAGE_LIMIT_REACHED` answer, or `undefined` for any other answer. */
export function usageLimitDetailsOf(status: number, body: unknown): unknown {
  if (status !== 402 || !body || typeof body !== 'object') return undefined;
  const error = (body as { error?: unknown }).error;
  if (!error || typeof error !== 'object') return undefined;
  const { code, details } = error as { code?: unknown; details?: unknown };
  return code === USAGE_LIMIT_REACHED ? (details ?? {}) : undefined;
}

/** Tells the listeners when `response` is a refused metered action; the response is left readable. */
export async function reportUsageLimit(response: Response): Promise<void> {
  if (response.status !== 402 || listeners.size === 0) return;
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  const details = usageLimitDetailsOf(response.status, body);
  if (details === undefined) return;
  for (const listener of listeners) listener(details);
}
