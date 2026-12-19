/**
 * The WeldCRM person custom fields WeldCoach reads and writes. The setup
 * (`setup/custom-fields.json`) creates them in each trainer's workspace; the
 * slugs here are the contract with the team app and the Square integration.
 */
export const FIELD = {
  heightCm: "height_cm",
  weightKg: "weight_kg",
  limitations: "limitations",
  limitationNotes: "limitation_notes",
  plan: "plan",
  planPrice: "plan_price",
  planStart: "plan_start",
  paymentStatus: "payment_status",
  lastPaidOn: "last_paid_on",
  lastPaidAmount: "last_paid_amount",
  nextBillingDate: "next_billing_date",
  squareCustomerId: "square_customer_id",
  memberAppId: "member_app_id",
  healthConsentOn: "health_consent_on",
} as const;

export type FieldSlug = (typeof FIELD)[keyof typeof FIELD];

export const PAYMENT_STATUSES = [
  "Paid",
  "Unpaid",
  "Paused",
  "Cancelled",
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const LIMITATIONS = [
  "Back",
  "Knee",
  "Shoulder",
  "Hip",
  "Heart condition",
  "Asthma",
  "Pregnancy",
  "Wheelchair user",
  "Other",
] as const;

/** A WeldCRM person as `/v1/people` returns it (the parts WeldCoach uses). */
export interface PersonRow {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  displayName?: string | null;
  email?: string | null;
  mobilePhone?: string | null;
  directPhone?: string | null;
  avatarUrl?: string | null;
  createdAt?: string | null;
  customFields?: Record<string, unknown> | null;
}

/** A client: a person with WeldCoach's fields read out of `customFields`. */
export interface Client {
  id: string;
  firstName: string;
  lastName: string;
  name: string;
  email: string | null;
  phone: string | null;
  avatarUrl: string | null;
  heightCm: number | null;
  weightKg: number | null;
  limitations: string[];
  limitationNotes: string | null;
  plan: string | null;
  planPrice: number | null;
  planStart: string | null;
  paymentStatus: PaymentStatus | null;
  lastPaidOn: string | null;
  lastPaidAmount: number | null;
  nextBillingDate: string | null;
  squareCustomerId: string | null;
  memberAppId: string | null;
  healthConsentOn: string | null;
}

function text(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function number(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** A date custom field as `YYYY-MM-DD` (the API may answer a full timestamp). */
export function dateOnly(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return match ? match[1] : null;
}

function list(value: unknown): string[] {
  if (Array.isArray(value))
    return value.filter((v): v is string => typeof v === "string" && v !== "");
  const single = text(value);
  return single ? [single] : [];
}

function paymentStatus(value: unknown): PaymentStatus | null {
  const raw = text(value);
  if (!raw) return null;
  const match = PAYMENT_STATUSES.find(
    (status) => status.toLowerCase() === raw.toLowerCase(),
  );
  return match ?? null;
}

export function toClient(row: PersonRow): Client {
  const custom = row.customFields ?? {};
  const firstName = text(row.firstName) ?? "";
  const lastName = text(row.lastName) ?? "";
  const name =
    text(row.displayName) ??
    text(row.fullName) ??
    (`${firstName} ${lastName}`.trim() || text(row.email) || "—");
  return {
    id: row.id,
    firstName,
    lastName,
    name,
    email: text(row.email),
    phone: text(row.mobilePhone) ?? text(row.directPhone),
    avatarUrl: text(row.avatarUrl),
    heightCm: number(custom[FIELD.heightCm]),
    weightKg: number(custom[FIELD.weightKg]),
    limitations: list(custom[FIELD.limitations]),
    limitationNotes: text(custom[FIELD.limitationNotes]),
    plan: text(custom[FIELD.plan]),
    planPrice: number(custom[FIELD.planPrice]),
    planStart: dateOnly(custom[FIELD.planStart]),
    paymentStatus: paymentStatus(custom[FIELD.paymentStatus]),
    lastPaidOn: dateOnly(custom[FIELD.lastPaidOn]),
    lastPaidAmount: number(custom[FIELD.lastPaidAmount]),
    nextBillingDate: dateOnly(custom[FIELD.nextBillingDate]),
    squareCustomerId: text(custom[FIELD.squareCustomerId]),
    memberAppId: text(custom[FIELD.memberAppId]),
    healthConsentOn: dateOnly(custom[FIELD.healthConsentOn]),
  };
}

/** Splits a typed name into first and last name (last word is the last name). */
export function splitName(full: string): {
  firstName: string;
  lastName: string;
} {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] ?? "", lastName: "" };
  return {
    firstName: parts.slice(0, -1).join(" "),
    lastName: parts[parts.length - 1],
  };
}
