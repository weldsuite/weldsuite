import type {
  AppRecord,
  ListResponse,
  SingleResponse,
  WeldApi,
} from "@weldsuite/app-sdk";
import {
  FIELD,
  toClient,
  type Client,
  type PaymentStatus,
  type PersonRow,
} from "./fields";
import { today } from "./billing";

/** One check-in (`measurements` collection). Weights and heights are metric. */
export interface Measurement extends Record<string, unknown> {
  personId: string;
  recordedOn: string;
  weightKg: number | null;
  heightCm?: number | null;
  bodyFatPct?: number | null;
  waistCm?: number | null;
  note?: string | null;
  source: "team-app" | "trainer";
}

/** One plan the trainer sells (`plans` collection). */
export interface Plan extends Record<string, unknown> {
  name: string;
  price: number;
  currency: string;
  period: "monthly" | "twice-monthly";
  description?: string | null;
  active: boolean;
}

/** A WeldCRM activity as `/v1/activities` returns it (the parts used here). */
export interface Activity {
  id: string;
  type: string;
  subject: string;
  description?: string | null;
  status?: string | null;
  tags?: string[] | null;
  createdAt: string;
  customFields?: Record<string, unknown> | null;
}

/** The tag WeldCoach (and the Square integration) put on payment activities. */
export const PAYMENT_TAG = "payment";

/** The custom field definition the API lists for people. */
export interface FieldDefinition {
  slug: string;
  name: string;
  fieldType: string;
}

const PAGE = 100;

/** Every page of a `/v1` list. */
async function all<T>(api: WeldApi, path: string): Promise<T[]> {
  const rows: T[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page += 1) {
    const sep = path.includes("?") ? "&" : "?";
    const url: string = `${path}${sep}limit=${PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
    const res: ListResponse<T> = await api.get<ListResponse<T>>(url);
    rows.push(...res.data);
    if (!res.pagination?.hasMore || !res.pagination.cursor) break;
    cursor = res.pagination.cursor;
  }
  return rows;
}

/** Every record of an app-storage collection matching `filter`. */
async function allRecords<T extends Record<string, unknown>>(
  api: WeldApi,
  collection: string,
  filter?: Record<string, unknown>,
): Promise<AppRecord<T>[]> {
  const records = api.records<T>(collection);
  const rows: AppRecord<T>[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page += 1) {
    const res = await records.list({ limit: PAGE, cursor, filter });
    rows.push(...res.data);
    if (!res.pagination?.hasMore || !res.pagination.cursor) break;
    cursor = res.pagination.cursor;
  }
  return rows;
}

// ── clients ─────────────────────────────────────────────────────────────────

export async function listClients(api: WeldApi): Promise<Client[]> {
  const people = await all<PersonRow>(api, "/v1/people");
  return people.map(toClient);
}

export async function getClient(api: WeldApi, id: string): Promise<Client> {
  const res = await api.get<SingleResponse<PersonRow>>(
    `/v1/people/${encodeURIComponent(id)}`,
  );
  return toClient(res.data);
}

export interface ClientInput {
  firstName: string;
  lastName: string;
  email?: string;
  phone?: string;
  customFields?: Record<string, unknown>;
}

function personBody(input: ClientInput): Record<string, unknown> {
  const body: Record<string, unknown> = {
    firstName: input.firstName,
    lastName: input.lastName,
  };
  if (input.email !== undefined) body.email = input.email;
  if (input.phone !== undefined) body.mobilePhone = input.phone;
  if (input.customFields) body.customFields = input.customFields;
  return body;
}

export async function createClient(
  api: WeldApi,
  input: ClientInput,
): Promise<Client> {
  const res = await api.post<SingleResponse<PersonRow>>(
    "/v1/people",
    personBody(input),
  );
  return toClient(res.data);
}

export async function updateClient(
  api: WeldApi,
  id: string,
  input: Partial<ClientInput>,
): Promise<Client> {
  const body: Record<string, unknown> = {};
  if (input.firstName !== undefined) body.firstName = input.firstName;
  if (input.lastName !== undefined) body.lastName = input.lastName;
  if (input.email !== undefined) body.email = input.email;
  if (input.phone !== undefined) body.mobilePhone = input.phone;
  if (input.customFields) body.customFields = input.customFields;
  const res = await api.patch<SingleResponse<PersonRow>>(
    `/v1/people/${encodeURIComponent(id)}`,
    body,
  );
  return toClient(res.data);
}

export async function setCustomFields(
  api: WeldApi,
  id: string,
  fields: Record<string, unknown>,
): Promise<Client> {
  return updateClient(api, id, { customFields: fields });
}

/** Deletes the person and their check-ins together (health data goes with them). */
export async function deleteClient(api: WeldApi, id: string): Promise<void> {
  const measurements = await allRecords<Measurement>(api, "measurements", {
    personId: id,
  });
  const records = api.records<Measurement>("measurements");
  for (const record of measurements) {
    await records.remove(record.id);
  }
  await api.delete(`/v1/people/${encodeURIComponent(id)}`);
}

export async function listPersonFields(
  api: WeldApi,
): Promise<FieldDefinition[]> {
  const res = await api.get<ListResponse<FieldDefinition>>(
    "/v1/people/custom-fields",
  );
  return res.data;
}

// ── activities: payments and notes ─────────────────────────────────────────

export async function listActivities(
  api: WeldApi,
  personId: string,
): Promise<Activity[]> {
  const rows = await all<Activity>(
    api,
    `/v1/activities?personId=${encodeURIComponent(personId)}`,
  );
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function isPayment(activity: Activity): boolean {
  return (activity.tags ?? []).includes(PAYMENT_TAG);
}

export async function addNote(
  api: WeldApi,
  personId: string,
  text: string,
): Promise<Activity> {
  const subject = text.length > 120 ? `${text.slice(0, 117)}…` : text;
  const res = await api.post<SingleResponse<Activity>>("/v1/activities", {
    type: "note",
    subject,
    description: text,
    personId,
    contactId: personId,
    status: "completed",
  });
  return res.data;
}

export interface PaymentInput {
  amount: number;
  currency: string;
  method: "cash" | "other";
  /** "Paid $50.00 in cash", already in the trainer's language. */
  subject: string;
}

/**
 * Marks a client paid without Square: the status, the date and the amount on
 * the person, and a payment activity on their timeline.
 */
export async function markPaid(
  api: WeldApi,
  personId: string,
  input: PaymentInput,
): Promise<Client> {
  const day = today();
  await api.post<SingleResponse<Activity>>("/v1/activities", {
    type: "note",
    subject: input.subject,
    personId,
    contactId: personId,
    status: "completed",
    tags: [PAYMENT_TAG],
    customFields: {
      payment: {
        amount: input.amount,
        currency: input.currency,
        method: input.method,
        paidOn: day,
      },
    },
  });
  return setCustomFields(api, personId, {
    [FIELD.paymentStatus]: "Paid" satisfies PaymentStatus,
    [FIELD.lastPaidOn]: day,
    [FIELD.lastPaidAmount]: input.amount,
  });
}

// ── app storage ─────────────────────────────────────────────────────────────

export async function listMeasurements(
  api: WeldApi,
  personId: string,
): Promise<AppRecord<Measurement>[]> {
  const rows = await allRecords<Measurement>(api, "measurements", { personId });
  return rows.sort(
    (a, b) =>
      b.data.recordedOn.localeCompare(a.data.recordedOn) ||
      (b.createdAt ?? "").localeCompare(a.createdAt ?? ""),
  );
}

/** Stores a check-in and copies the new weight (and height) onto the person. */
export async function addMeasurement(
  api: WeldApi,
  measurement: Measurement,
): Promise<AppRecord<Measurement>> {
  const record = await api
    .records<Measurement>("measurements")
    .create(measurement);
  const fields: Record<string, unknown> = {};
  if (measurement.weightKg !== null && measurement.weightKg !== undefined)
    fields[FIELD.weightKg] = measurement.weightKg;
  if (measurement.heightCm !== null && measurement.heightCm !== undefined)
    fields[FIELD.heightCm] = measurement.heightCm;
  if (Object.keys(fields).length > 0)
    await setCustomFields(api, measurement.personId, fields);
  return record;
}

export async function listPlans(api: WeldApi): Promise<AppRecord<Plan>[]> {
  const rows = await allRecords<Plan>(api, "plans");
  return rows.sort(
    (a, b) =>
      Number(b.data.active) - Number(a.data.active) ||
      a.data.name.localeCompare(b.data.name),
  );
}

export async function savePlan(
  api: WeldApi,
  plan: Plan,
  id?: string,
): Promise<AppRecord<Plan>> {
  const plans = api.records<Plan>("plans");
  return id ? plans.update(id, plan) : plans.create(plan);
}

export interface AppSettings {
  units: "metric" | "us";
}

export async function loadSettings(api: WeldApi): Promise<AppSettings> {
  const stored = await api.kv.get<Partial<AppSettings>>("settings");
  return { units: stored?.units === "us" ? "us" : "metric" };
}

/** What the billing check leaves behind for the Unpaid page. */
export interface BillingCheck {
  ranOn: string;
  flagged: number;
}

export async function loadLastBillingCheck(
  api: WeldApi,
): Promise<BillingCheck | null> {
  return api.kv.get<BillingCheck>("billing:last-check");
}
