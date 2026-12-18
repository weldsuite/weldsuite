/**
 * Access to apps that are on request only (WeldReach first): the pure rules
 * the admin console shares between its server actions and its screens, kept
 * free of `server-only` and the database so they can be unit tested.
 *
 *   - which action is allowed from which status, and the update it makes
 *   - the limits form: text fields in, `WeldReachLimits` out
 *   - labels and rates for the request answers and the usage figures
 *
 * Reads and writes live in `lib/app-access-data.ts` and `actions/app-access.ts`.
 * See weldsuite-documentation/plans/weldreach.md ("Access and gating").
 */

import {
  WELDREACH_APP_CODE,
  WELDREACH_CONSENT_COUNTRIES,
  WELDREACH_DEFAULT_LIMITS,
  weldReachLimitsSchema,
  resolveWeldReachLimits,
  type AppAccessStatus,
  type WeldReachLimits,
  type WeldReachTermKey,
} from '@weldsuite/app-api-client/schemas/reach';
import { APP_STORE, appStoreListing } from '@weldsuite/permissions/app-store';
import { adminCopy, adminIntlLocale, fill } from './i18n';

export { WELDREACH_APP_CODE, WELDREACH_CONSENT_COUNTRIES };

/** The App Store's name for an app, else its code. */
export function appStoreName(appCode: string): string {
  return appStoreListing(appCode)?.name ?? appCode;
}

/**
 * With no access row yet, only an approval of an app the App Store lists can
 * start one. Returns the refusal, if any.
 */
export function refusalWithoutRow(action: AccessAction, appCode: string): string | null {
  if (action !== 'approve') return adminCopy().appAccess.errors.notRequested;
  return appStoreListing(appCode) ? null : fill(adminCopy().appAccess.errors.unknownApp, { app: appCode });
}

/**
 * Every on-request app (the App Store's `requiresApproval` listings) with the
 * workspace's access to it, from `accessByCode`. An app it has access for that
 * is no longer on request still shows, so access is never hidden.
 */
export function onRequestAppEntries<A extends { appName: string }>(
  accessByCode: ReadonlyMap<string, A>,
): { appCode: string; appName: string; access: A | null }[] {
  const entries = APP_STORE.filter((app) => app.requiresApproval).map((app) => ({
    appCode: app.code,
    appName: app.name,
    access: accessByCode.get(app.code) ?? null,
  }));
  for (const [code, access] of accessByCode) {
    if (!entries.some((e) => e.appCode === code)) entries.push({ appCode: code, appName: access.appName, access });
  }
  return entries;
}

/** The stored limits with the defaults filled in per key. */
export const resolveLimits = resolveWeldReachLimits;
export type { AppAccessStatus, WeldReachLimits };

export const ACCESS_STATUSES: readonly AppAccessStatus[] = ['requested', 'approved', 'rejected', 'suspended', 'revoked'];

export function isAccessStatus(value: unknown): value is AppAccessStatus {
  return typeof value === 'string' && (ACCESS_STATUSES as readonly string[]).includes(value);
}

/** Status names in the console's language. */
export function statusLabels(): Record<AppAccessStatus, string> {
  return adminCopy().appAccess.statuses;
}

// ---------------------------------------------------------------------------
// Status actions
// ---------------------------------------------------------------------------

export type AccessAction = 'approve' | 'reject' | 'suspend' | 'unsuspend' | 'revoke';

/** A workspace with no row at all is `none`: staff may grant it access without a request. */
type StartStatus = AppAccessStatus | 'none';

const ALLOWED_FROM: Record<AccessAction, readonly StartStatus[]> = {
  // Also from rejected / revoked: staff may change their mind without a new request.
  approve: ['none', 'requested', 'rejected', 'revoked'],
  reject: ['requested'],
  suspend: ['approved'],
  unsuspend: ['suspended'],
  revoke: ['approved', 'suspended'],
};

export const ACTION_TARGET: Record<AccessAction, AppAccessStatus> = {
  approve: 'approved',
  reject: 'rejected',
  suspend: 'suspended',
  unsuspend: 'approved',
  revoke: 'revoked',
};

const ACTION_ORDER: readonly AccessAction[] = ['approve', 'reject', 'unsuspend', 'suspend', 'revoke'];

export function availableActions(status: StartStatus): AccessAction[] {
  return ACTION_ORDER.filter((a) => ALLOWED_FROM[a].includes(status));
}

export const MIN_REASON_LENGTH = 3;

export interface AccessUpdate {
  status: AppAccessStatus;
  reviewedBy: string;
  reviewedAt: Date;
  /** Shown to the workspace while rejected; cleared by every other action. */
  rejectionReason: string | null;
  /** Shown to the workspace while suspended; cleared by every other action. */
  suspendedReason: string | null;
  /** Only set when the limits must change (approval of a row with none). */
  limits?: Record<string, unknown>;
}

export type PlannedUpdate = { ok: true; set: AccessUpdate } | { ok: false; error: string };

/**
 * What an action does to an access row, or why it is refused. Every action
 * needs a reason (it goes in the activity log); reject and suspend also show
 * it to the workspace. Revoking keeps its reason in the log only: the row has
 * no column for it.
 */
export function planAccessUpdate(params: {
  action: AccessAction;
  from: StartStatus;
  appCode: string;
  reason: string;
  reviewer: string;
  currentLimits: Record<string, unknown>;
  now?: Date;
}): PlannedUpdate {
  const { action, from, appCode, reviewer } = params;
  const reason = params.reason.trim();
  const t = adminCopy().appAccess;

  if (!ALLOWED_FROM[action].includes(from)) {
    const status = from === 'none' ? t.errors.notRequestedStatus : t.statuses[from].toLowerCase();
    return { ok: false, error: fill(t.errors.cannot, { action: t.actions[action].toLowerCase(), status }) };
  }
  if (reason.length < MIN_REASON_LENGTH) {
    return { ok: false, error: fill(t.errors.reasonTooShort, { min: MIN_REASON_LENGTH }) };
  }

  const set: AccessUpdate = {
    status: ACTION_TARGET[action],
    reviewedBy: reviewer,
    reviewedAt: params.now ?? new Date(),
    rejectionReason: action === 'reject' ? reason : null,
    suspendedReason: action === 'suspend' ? reason : null,
  };
  if (action === 'approve' && appCode === WELDREACH_APP_CODE && Object.keys(params.currentLimits).length === 0) {
    set.limits = { ...WELDREACH_DEFAULT_LIMITS };
  }
  return { ok: true, set };
}

// ---------------------------------------------------------------------------
// Limits form
// ---------------------------------------------------------------------------

/** The limits as the form edits them: numbers as text, domains one per line. */
export interface LimitsFormValues {
  maxDomains: string;
  maxMailboxes: string;
  maxDailySends: string;
  allowConsumerRecipients: boolean;
  forceAllowDomains: string;
}

export function limitsToFormValues(stored: Record<string, unknown> | null | undefined): LimitsFormValues {
  const limits = resolveWeldReachLimits(stored);
  return {
    maxDomains: String(limits.maxDomains),
    maxMailboxes: String(limits.maxMailboxes),
    maxDailySends: String(limits.maxDailySends),
    allowConsumerRecipients: limits.allowConsumerRecipients,
    forceAllowDomains: limits.forceAllowDomains.join('\n'),
  };
}

const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Splits the textarea on lines, commas and spaces; lowercases, strips a trailing dot, de-duplicates. */
export function parseDomainList(text: string): { domains: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const value = raw.trim().toLowerCase().replace(/\.$/, '');
    if (!value) continue;
    if (!DOMAIN.test(value)) {
      invalid.push(raw.trim());
      continue;
    }
    seen.add(value);
  }
  return { domains: [...seen], invalid };
}

function parseCount(label: string, raw: string): { ok: true; value: number } | { ok: false; error: string } {
  const text = raw.trim();
  if (!/^\d+$/.test(text)) return { ok: false, error: fill(adminCopy().appAccess.errors.wholeNumber, { label }) };
  return { ok: true, value: Number(text) };
}

export function parseLimitsForm(
  values: LimitsFormValues,
): { ok: true; limits: WeldReachLimits } | { ok: false; error: string } {
  const t = adminCopy().appAccess;
  const domains = parseCount(t.limits.maxDomains, values.maxDomains);
  if (!domains.ok) return domains;
  const mailboxes = parseCount(t.limits.maxMailboxes, values.maxMailboxes);
  if (!mailboxes.ok) return mailboxes;
  const sends = parseCount(t.limits.maxDailySendsField, values.maxDailySends);
  if (!sends.ok) return sends;

  const list = parseDomainList(values.forceAllowDomains);
  if (list.invalid.length > 0) {
    return { ok: false, error: fill(t.errors.notDomain, { domains: list.invalid.slice(0, 5).join(', ') }) };
  }

  const parsed = weldReachLimitsSchema.safeParse({
    maxDomains: domains.value,
    maxMailboxes: mailboxes.value,
    maxDailySends: sends.value,
    allowConsumerRecipients: values.allowConsumerRecipients === true,
    forceAllowDomains: list.domains,
  });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue ? `${issue.path.join('.')}: ${issue.message}` : t.errors.invalidLimits };
  }
  return { ok: true, limits: parsed.data };
}

// ---------------------------------------------------------------------------
// Request answers
// ---------------------------------------------------------------------------

/** The terms the requester ticks, in the console's language. The keys come from `WELDREACH_TERMS`. */
export function termLabels(): Record<WeldReachTermKey, string> {
  return adminCopy().appAccess.terms;
}

export function listSourceLabel(source: string): string {
  return adminCopy().appAccess.listSources[source] ?? source;
}

export function isConsentCountry(code: string): boolean {
  return (WELDREACH_CONSENT_COUNTRIES as readonly string[]).includes(code.toUpperCase());
}

/** `NL` → `Netherlands (NL)` (in the console's language); unknown codes are shown as they are. */
export function countryLabel(code: string): string {
  const upper = code.toUpperCase();
  try {
    const name = new Intl.DisplayNames([adminIntlLocale()], { type: 'region' }).of(upper);
    return name && name !== upper ? fill(adminCopy().appAccess.countryLabel, { name, code: upper }) : upper;
  } catch {
    return upper;
  }
}

// ---------------------------------------------------------------------------
// Usage
// ---------------------------------------------------------------------------

/** What the workspace has used. A figure is null when it could not be read (tables missing on an old tenant). */
export interface ReachUsage {
  domains: number | null;
  mailboxes: number | null;
  sent24h: number | null;
  sent7d: number | null;
  bounced7d: number | null;
  replies7d: number | null;
}

export const EMPTY_USAGE: ReachUsage = {
  domains: null,
  mailboxes: null,
  sent24h: null,
  sent7d: null,
  bounced7d: null,
  replies7d: null,
};

/** `part / whole` as a fraction, or null when there is nothing to divide by. */
export function rate(part: number | null, whole: number | null): number | null {
  if (part === null || whole === null || whole <= 0) return null;
  return part / whole;
}

export function formatRate(value: number | null): string {
  if (value === null) return '—';
  const digits = value < 0.1 ? 1 : 0;
  return new Intl.NumberFormat(adminIntlLocale(), {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function formatCount(value: number | null): string {
  return value === null ? '—' : value.toLocaleString(adminIntlLocale());
}

/** `12 / 30`, or `12` when there is no limit to compare with, `—` when unknown. */
export function formatAgainstLimit(used: number | null, limit: number | null): string {
  if (used === null) return '—';
  return limit === null ? formatCount(used) : `${formatCount(used)} / ${formatCount(limit)}`;
}
