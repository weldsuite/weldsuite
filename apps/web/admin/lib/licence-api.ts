import '@tanstack/react-start/server-only';

import type { AdminIdentity } from './auth';
import { adminCopy } from './i18n';
import { callInternalApi, toLiveState, type InternalApiResult, type LiveState } from './internal-api';
import { isLicenceStatus, type LicenceStatus } from './licence';

export type { LicenceStatus };

/**
 * Server-only client for the Rust server's install-licence endpoints
 * (`/internal/licence`, at `MAIL_API_URL`; ADR OPS-028), on the transport the
 * outbound guard uses. Never throws: a screen gets a `LiveState` and shows why
 * there is no licence to show instead of crashing.
 */

const PATH = '/internal/licence';

/** The install's licence: state, source, what it allows and how many seats are used. */
export async function loadLicenceStatus(identity: AdminIdentity): Promise<LiveState<LicenceStatus>> {
  const copy = adminCopy().licence;
  const result = await callInternalApi<unknown>('GET', PATH, { identity, copy: copy.errors });
  return toLiveState(result, isLicenceStatus, copy.errors.notUnderstood);
}

/**
 * Store a licence token. The server checks the signature and dates; its error
 * (`LICENCE_INVALID`, `LICENCE_FROM_ENVIRONMENT`, `FORBIDDEN`, …) comes back
 * as `{ ok: false, code, error }` with the server's own message.
 */
export async function applyLicenceToken(
  identity: AdminIdentity,
  input: { token: string; reason: string },
): Promise<InternalApiResult<LicenceStatus>> {
  const copy = adminCopy().licence;
  const result = await callInternalApi<unknown>('POST', PATH, { identity, copy: copy.errors, body: input });
  if (!result.ok) return result;
  if (!isLicenceStatus(result.data)) return { ok: false, code: 'NOT_UNDERSTOOD', error: copy.errors.notUnderstood };
  return { ok: true, data: result.data };
}
