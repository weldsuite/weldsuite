import '@tanstack/react-start/server-only';

import type { AdminIdentity } from './auth';
import { isOutboundInspect, isPlatformStatus, type OutboundInspect, type PlatformStatus } from './outbound-mail';
import { callInternalApi, isInternalApiConfigured, toLiveState, type InternalApiResult, type LiveState } from './internal-api';
import { adminCopy } from './i18n';

export type { OutboundInspect };

/**
 * Server-only client for the Rust server's internal outbound-guard endpoints
 * (`/internal/outbound/*`, at `MAIL_API_URL`, which the Helm chart points at
 * the server). The counters live in the server's outbound ledgers (Valkey), so
 * the live view (usage, risk, shadow-mode denials, the platform breaker) and
 * the "reload the policy now" and "review this workspace" calls go through it.
 * This console holds the shared OUTBOUND_ADMIN_SECRET and passes the
 * signed-in admin along.
 *
 * Everything else on the Outbound mail screens reads the master DB, so they
 * still work, without the live view, when this is not configured.
 */

export type MailApiResult<T> = InternalApiResult<T>;

export type { LiveState };

export const isMailApiConfigured = isInternalApiConfigured;

function callMailApi<T>(
  method: 'GET' | 'POST',
  path: string,
  options: { identity: AdminIdentity; body?: unknown },
): Promise<MailApiResult<T>> {
  return callInternalApi<T>(method, `/internal/outbound${path}`, { ...options, copy: adminCopy().outboundMail.errors });
}

function toLive<T>(result: MailApiResult<unknown>, check: (data: unknown) => data is T): LiveState<T> {
  return toLiveState(result, check, adminCopy().outboundMail.errors.notUnderstood);
}

/** Live usage, risk and shadow-mode denials for one workspace (master id). */
export async function loadOutboundInspect(identity: AdminIdentity, workspaceId: string): Promise<LiveState<OutboundInspect>> {
  const result = await callMailApi<unknown>('GET', `/inspect?workspaceId=${encodeURIComponent(workspaceId)}`, { identity });
  return toLive(result, isOutboundInspect);
}

/** The platform breaker: whether first-contact mail is stopped platform-wide, and today's count against the quota. */
export async function loadPlatformStatus(identity: AdminIdentity): Promise<LiveState<PlatformStatus>> {
  const result = await callMailApi<unknown>('GET', '/platform', { identity });
  return toLive(result, isPlatformStatus);
}

/** Make the workspace's ledger reload its policy now instead of within the minute. */
export async function refreshOutboundLedger(
  identity: AdminIdentity,
  workspaceId: string,
): Promise<MailApiResult<{ ok: true }>> {
  return callMailApi<{ ok: true }>('POST', '/refresh', { identity, body: { workspaceId } });
}

/** Queue an AI review of the workspace's biggest template today; `queued` is false when there is none. */
export async function queueOutboundReview(
  identity: AdminIdentity,
  workspaceId: string,
): Promise<MailApiResult<{ queued: boolean }>> {
  const result = await callMailApi<{ queued?: unknown }>('POST', '/review', { identity, body: { workspaceId } });
  if (!result.ok) return result;
  return { ok: true, data: { queued: result.data?.queued === true } };
}
