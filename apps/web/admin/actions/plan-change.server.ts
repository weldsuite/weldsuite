import '@tanstack/react-start/server-only';

import { guardWrite } from '@/lib/auth';
import { adminCopy } from '@/lib/i18n';
import { callInternalApi, type InternalApiResult } from '@/lib/internal-api';
import { mollieBillingCopy } from '@/lib/mollie-billing-copy';
import { planRefusalMessage } from '@/lib/plan-change-copy';
import { MAX_SEAT_PRICE_CENTS } from '@/lib/seat-price';
import type { ActionResult } from './workspaces';

/**
 * Staff change a workspace's plan from the console (ADR BILL-021): a paid
 * plan on Mollie at a seat price of their own, a comp (ADR BILL-011), or the
 * end of a comp. `guardWrite()` (no read-only viewers), a first check of the
 * input, then the Rust server's `/internal/billing` (at `MAIL_API_URL`, with
 * `OUTBOUND_ADMIN_SECRET`) applies `weldsuite admin billing`'s rules and
 * writes the change and its `admin_audit_events` row as the signed-in admin.
 */

/** What a paid plan change did (`POST /internal/billing/workspaces/{id}/plan`). */
export interface PlanChanged {
  planId: string;
  planName: string;
  seats: number;
  unitAmount: number;
  cycle: string;
  listPrice: number | null;
  periodEnd: string | null;
  droppedScheduled: boolean;
  undidCancel: boolean;
}

function isPlanChanged(data: unknown): data is PlanChanged {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return (
    typeof d.planId === 'string' &&
    typeof d.planName === 'string' &&
    typeof d.seats === 'number' &&
    typeof d.unitAmount === 'number' &&
    typeof d.cycle === 'string'
  );
}

function path(workspaceId: string, action: 'plan' | 'comp' | 'uncomp'): string {
  return `/internal/billing/workspaces/${encodeURIComponent(workspaceId)}/${action}`;
}

/** The guard and the reason, or why not. */
async function guarded(reason: string) {
  const guard = await guardWrite();
  if (!guard.ok) return { ok: false as const, error: guard.error };
  const trimmed = reason.trim();
  if (trimmed.length < 3) return { ok: false as const, error: adminCopy().staff.errors.reason };
  return { ok: true as const, identity: guard.identity, reason: trimmed.slice(0, 500) };
}

/** A failed call as the action's error: the not-configured text, a known refusal, else the server's message. */
function failure(result: Extract<InternalApiResult<unknown>, { ok: false }>): ActionResult<never> {
  const copy = adminCopy();
  if (result.code === 'NOT_CONFIGURED') return { ok: false, error: copy.licence.errors.apiNotConfigured };
  return { ok: false, error: planRefusalMessage(mollieBillingCopy().planDialog, result, result.error) };
}

/** Moves a workspace paying through Mollie to a plan, seats and seat price (cents before VAT). */
export async function changeWorkspacePlan(input: {
  workspaceId: string;
  planId: string;
  seats: number;
  unitAmount: number;
  reason: string;
}): Promise<ActionResult<PlanChanged>> {
  const g = await guarded(input.reason);
  if (!g.ok) return g;
  const e = mollieBillingCopy().planDialog.errors;
  if (!Number.isInteger(input.seats) || input.seats < 1) return { ok: false, error: e.seats };
  if (!Number.isInteger(input.unitAmount) || input.unitAmount < 0 || input.unitAmount > MAX_SEAT_PRICE_CENTS) {
    return { ok: false, error: e.price };
  }
  const result = await callInternalApi<unknown>('POST', path(input.workspaceId, 'plan'), {
    identity: g.identity,
    copy: adminCopy().licence.errors,
    body: { planId: input.planId, seats: input.seats, unitAmount: input.unitAmount, reason: g.reason },
  });
  if (!result.ok) return failure(result);
  if (!isPlanChanged(result.data)) return { ok: false, error: adminCopy().licence.errors.notUnderstood };
  return { ok: true, data: result.data };
}

/**
 * A complimentary plan: `planId` and `seats` (left out for a workspace paying
 * through Mollie, which keeps its own), until the end of `until`
 * (`YYYY-MM-DD`) or open-ended.
 */
export async function compWorkspace(input: {
  workspaceId: string;
  planId: string | null;
  seats: number | null;
  until: string | null;
  reason: string;
}): Promise<ActionResult<null>> {
  const g = await guarded(input.reason);
  if (!g.ok) return g;
  const e = mollieBillingCopy().planDialog.errors;
  if (input.seats !== null && (!Number.isInteger(input.seats) || input.seats < 1)) return { ok: false, error: e.seats };
  if (input.until !== null && !/^\d{4}-\d{2}-\d{2}$/.test(input.until)) return { ok: false, error: e.until };
  const result = await callInternalApi<unknown>('POST', path(input.workspaceId, 'comp'), {
    identity: g.identity,
    copy: adminCopy().licence.errors,
    body: { planId: input.planId, seats: input.seats, until: input.until, reason: g.reason },
  });
  if (!result.ok) return failure(result);
  return { ok: true, data: null };
}

/** Ends a workspace's comp now. */
export async function uncompWorkspace(input: { workspaceId: string; reason: string }): Promise<ActionResult<null>> {
  const g = await guarded(input.reason);
  if (!g.ok) return g;
  const result = await callInternalApi<unknown>('POST', path(input.workspaceId, 'uncomp'), {
    identity: g.identity,
    copy: adminCopy().licence.errors,
    body: { reason: g.reason },
  });
  if (!result.ok) return failure(result);
  return { ok: true, data: null };
}
