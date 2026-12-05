import { z } from 'zod';
import { adminCopy, fill, formatNumber, pluralText } from './i18n';

/**
 * The install licence as the Rust server reports it (`GET /internal/licence`,
 * ADR OPS-028). Free of `server-only` so the page and its form can use the
 * types, the parsing and the formatting.
 */

export const LICENCE_STATES = ['community', 'valid', 'grace', 'expired'] as const;
export type LicenceState = (typeof LICENCE_STATES)[number];

export const LICENCE_SOURCES = ['none', 'environment', 'database'] as const;
export type LicenceSource = (typeof LICENCE_SOURCES)[number];

export type LicenceDetails = {
  id: string;
  keyId: string;
  customer: string;
  edition: string;
  /** Null = unlimited. */
  seats: number | null;
  /** `'*'` = every module; else app codes like `weldcrm`. */
  modules: '*' | string[];
  support: string;
  lts: boolean;
  issuedAt: string;
  notBefore: string;
  expiresAt: string;
  readOnlyAt: string;
};

export type LicenceStatus = {
  state: LicenceState;
  source: LicenceSource;
  licence: LicenceDetails | null;
  /** Whole days until `expiresAt` (valid) or `readOnlyAt` (grace). */
  daysLeft: number | null;
  /** Active members across the whole install. */
  seatsUsed: number;
  /** When the stored licence was applied (database source). */
  updatedAt: string | null;
  updatedBy: string | null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isText = (value: unknown): value is string => typeof value === 'string';

const isNullableText = (value: unknown): value is string | null => value === null || isText(value);

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

function isLicenceDetails(value: unknown): value is LicenceDetails {
  if (!isRecord(value)) return false;
  const { modules } = value;
  return (
    isText(value.id) &&
    isText(value.keyId) &&
    isText(value.customer) &&
    isText(value.edition) &&
    (value.seats === null || isCount(value.seats)) &&
    (modules === '*' || (Array.isArray(modules) && modules.every(isText))) &&
    isText(value.support) &&
    typeof value.lts === 'boolean' &&
    isText(value.issuedAt) &&
    isText(value.notBefore) &&
    isText(value.expiresAt) &&
    isText(value.readOnlyAt)
  );
}

/** Whether the server's answer has the shape the page reads. */
export function isLicenceStatus(value: unknown): value is LicenceStatus {
  if (!isRecord(value)) return false;
  return (
    (LICENCE_STATES as readonly unknown[]).includes(value.state) &&
    (LICENCE_SOURCES as readonly unknown[]).includes(value.source) &&
    (value.licence === null || isLicenceDetails(value.licence)) &&
    (value.daysLeft === null || (typeof value.daysLeft === 'number' && Number.isFinite(value.daysLeft))) &&
    isCount(value.seatsUsed) &&
    isNullableText(value.updatedAt) &&
    isNullableText(value.updatedBy)
  );
}

/** The `wsl1.` prefix every licence token starts with. */
export const LICENCE_TOKEN_PREFIX = 'wsl1.';

/** The most a token or reason may hold: a licence file is a few KiB. */
export const LICENCE_TOKEN_MAX = 16_384;
export const LICENCE_REASON_MAX = 500;

/**
 * What the apply form sends. The token is trimmed of surrounding whitespace
 * (pasting adds a newline), the reason needs 3 characters. Messages are read
 * per parse, in the console's language.
 */
export function licenceApplySchema() {
  const t = adminCopy();
  return z.object({
    token: z
      .string()
      .trim()
      .min(1, t.licence.apply.tokenInvalid)
      .max(LICENCE_TOKEN_MAX, t.shared.invalidRequest)
      .refine((token) => token.startsWith(LICENCE_TOKEN_PREFIX), t.licence.apply.tokenInvalid),
    reason: z.string().trim().min(3, t.common.reasonTooShort).max(LICENCE_REASON_MAX, t.shared.invalidRequest),
  });
}

export type LicenceApplyInput = z.infer<ReturnType<typeof licenceApplySchema>>;

/** Check the form's two fields. The first problem's message, or the cleaned input. */
export function parseLicenceApply(input: unknown): { ok: true; data: LicenceApplyInput } | { ok: false; error: string } {
  const parsed = licenceApplySchema().safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  return { ok: false, error: parsed.error.issues[0]?.message ?? adminCopy().shared.invalidRequest };
}

/** The state's name in the console's language. */
export function licenceStateLabel(state: LicenceState): string {
  return adminCopy().licence.states[state];
}

/** The source's name in the console's language. */
export function licenceSourceLabel(source: LicenceSource): string {
  return adminCopy().licence.sources[source];
}

/** The status badge's variant: green while valid, amber in grace, red once expired. */
export function licenceStateVariant(state: LicenceState): 'success' | 'warning' | 'destructive' | 'secondary' {
  switch (state) {
    case 'valid':
      return 'success';
    case 'grace':
      return 'warning';
    case 'expired':
      return 'destructive';
    default:
      return 'secondary';
  }
}

/** `12 of 25`, or `12 (unlimited)` when the licence sets no seat cap. */
export function seatsText(used: number, seats: number | null): string {
  const t = adminCopy().licence;
  return seats === null
    ? fill(t.seatsUnlimited, { used: formatNumber(used) })
    : fill(t.seatsOf, { used: formatNumber(used), limit: formatNumber(seats) });
}

/** The modules a licence covers, in one line: "Every module" or the app codes. */
export function modulesText(modules: '*' | string[]): string {
  if (modules === '*') return adminCopy().licence.modulesAll;
  return modules.length === 0 ? '—' : modules.join(adminCopy().shared.listSeparator);
}

/** `12 days` / `1 day`, or a dash when the state has no countdown. */
export function daysLeftText(daysLeft: number | null): string {
  if (daysLeft === null) return '—';
  return pluralText(Math.max(0, daysLeft), adminCopy().licence.daysLeftValue);
}

/** Whether the form may be used: not for viewers, and not when the licence comes from the environment. */
export function licenceFormState(source: LicenceSource, canWrite: boolean): 'open' | 'environment' | 'viewer' {
  if (source === 'environment') return 'environment';
  return canWrite ? 'open' : 'viewer';
}
