import '@tanstack/react-start/server-only';

import type { AdminIdentity } from './auth';
import { fill } from './i18n';

/**
 * Server-only transport for the Rust server's internal admin endpoints
 * (`/internal/*`, at `MAIL_API_URL`, which the Helm chart points at the
 * server). This console holds the shared OUTBOUND_ADMIN_SECRET and passes the
 * signed-in admin along. The outbound guard (`./outbound-api.ts`) and the
 * install licence (`./licence-api.ts`) are built on it.
 */

export type InternalApiResult<T> =
  | { ok: true; data: T }
  /** `details` is the server's `error.details`, when it sent any. */
  | { ok: false; code: string; error: string; details?: unknown };

/** What a screen gets for a live panel; never throws. */
export type LiveState<T> = { kind: 'ok'; data: T } | { kind: 'not_configured' } | { kind: 'error'; message: string };

/** The messages for the failures the transport itself reports, in the console's language. */
export interface InternalApiErrorCopy {
  apiNotConfigured: string;
  unreachable: string;
  /** `{status}` is the HTTP status. */
  answered: string;
}

/** Page loads wait less than actions: the screen still renders without the live view. */
const READ_TIMEOUT_MS = 8_000;
const WRITE_TIMEOUT_MS = 15_000;

function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === '/') end--;
  return url.slice(0, end);
}

function config(): { baseUrl: string; secret: string } | null {
  const baseUrl = withoutTrailingSlashes(process.env.MAIL_API_URL?.trim() ?? '');
  const secret = process.env.OUTBOUND_ADMIN_SECRET?.trim();
  if (!baseUrl || !secret) return null;
  return { baseUrl, secret };
}

export function isInternalApiConfigured(): boolean {
  return config() !== null;
}

/** Call `path` (for example `/internal/licence`) on the server as the signed-in admin. Never throws. */
export async function callInternalApi<T>(
  method: 'GET' | 'POST',
  path: string,
  options: { identity: AdminIdentity; copy: InternalApiErrorCopy; body?: unknown },
): Promise<InternalApiResult<T>> {
  const cfg = config();
  const t = options.copy;
  if (!cfg) return { ok: false, code: 'NOT_CONFIGURED', error: t.apiNotConfigured };

  const headers: Record<string, string> = {
    'x-admin-secret': cfg.secret,
    'x-admin-email': options.identity.email,
    'x-admin-user-id': options.identity.userId,
  };
  if (options.body !== undefined) headers['content-type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: 'no-store',
      signal: AbortSignal.timeout(method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS),
    });
  } catch (err) {
    return {
      ok: false,
      code: 'UNREACHABLE',
      error: err instanceof Error ? err.message : t.unreachable,
    };
  }

  const payload = (await res.json().catch(() => null)) as {
    data?: T;
    error?: { code?: string; message?: string; details?: unknown };
  } | null;
  if (res.ok && payload && 'data' in payload) return { ok: true, data: payload.data as T };
  return {
    ok: false,
    code: payload?.error?.code ?? `HTTP_${res.status}`,
    error: payload?.error?.message ?? fill(t.answered, { status: res.status }),
    ...(payload?.error?.details === undefined ? {} : { details: payload.error.details }),
  };
}

/** A call's result as a live panel's state: the answer checked by `check`, or why there is none. */
export function toLiveState<T>(
  result: InternalApiResult<unknown>,
  check: (data: unknown) => data is T,
  notUnderstood: string,
): LiveState<T> {
  if (result.ok) {
    return check(result.data) ? { kind: 'ok', data: result.data } : { kind: 'error', message: notUnderstood };
  }
  if (result.code === 'NOT_CONFIGURED') return { kind: 'not_configured' };
  return { kind: 'error', message: result.error };
}
