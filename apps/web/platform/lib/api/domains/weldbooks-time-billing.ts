/**
 * WeldBooks time billing client (phase 6, Rust only: edition feature
 * `books-time-billing`): the billable WeldFlow time per customer and project
 * that is not invoiced yet, invoicing it once, and a project's finance. Shapes
 * mirror `rust/modules/books-sales/src/time_billing.rs`. Every answer is `{ data }`.
 */
import { weldbooksApi } from '../weldbooks-client';
import type { Invoice } from './weldbooks';

export interface DataEnvelope<T> {
  data: T;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  }
  const text = qs.toString();
  return text ? `?${text}` : '';
}

/** Where an entry's rate came from; `none` is billed at zero until a rate is set. */
export type RateSource = 'entry' | 'project' | 'member' | 'none';

export interface UnbilledEntry {
  id: string;
  /** `YYYY-MM-DD`. */
  date: string;
  userId: string;
  userName: string;
  taskId: string | null;
  taskTitle: string | null;
  description: string | null;
  activity: string | null;
  /** Decimal text, up to two decimals. */
  hours: string;
  rate: string;
  amount: string;
  rateSource: RateSource;
}

/** A cost of a project: a supplier bill's line, or an expense claim. */
export interface CostRef {
  source: 'bill' | 'declaration';
  id: string;
}

export interface UnbilledCost extends CostRef {
  /** `YYYY-MM-DD`. */
  date: string;
  description: string;
  /** What it cost: a bill line without VAT, a claim as it was claimed. */
  amount: string;
}

export interface UnbilledProject {
  projectId: string;
  name: string;
  hours: string;
  /** The value of the hours. */
  amount: string;
  costAmount: string;
  entries: UnbilledEntry[];
  /** Only the kinds of cost the member may read. */
  costs: UnbilledCost[];
}

/** A customer billed in two currencies appears once per currency. */
export interface UnbilledCustomer {
  /** `contactId` is the WeldCRM company or person while it has no WeldBooks contact yet. */
  customer: { contactId: string; name: string };
  hours: string;
  /** The value of the hours. */
  amount: string;
  costAmount: string;
  currency: string;
  projects: UnbilledProject[];
}

export interface UnbilledParams {
  customerId?: string;
  projectId?: string;
  /** Only time from this date on (`YYYY-MM-DD`). */
  from?: string;
  /** Only time up to and including this date (`YYYY-MM-DD`). */
  to?: string;
}

export const TIME_GROUPINGS = ['task', 'project', 'person', 'activity', 'entry'] as const;
export type TimeGrouping = (typeof TIME_GROUPINGS)[number];

export interface InvoiceFromTimeInput {
  /** With `costs`, 1 to 500. */
  timeEntryIds: string[];
  costs?: CostRef[];
  grouping: TimeGrouping;
  /** Appends to this draft of the same customer instead of making a new one. */
  invoiceId?: string;
  entityId?: string;
}

export interface TimeInvoiceItem {
  id: string;
  description: string;
  quantity?: string | number | null;
  unitPrice?: string | number | null;
  projectId?: string | null;
}

export type InvoiceFromTime = Invoice & { items?: TimeInvoiceItem[] };

/** An amount per currency. */
export interface FinanceAmount {
  currency: string;
  amount: string;
}

/** The unbilled hours of a project in one currency. */
export interface UnbilledSum extends FinanceAmount {
  /** Decimal text, up to two decimals. */
  hours: string;
}

export interface ProjectFinance {
  projectId: string;
  /** Who the project is billed to; null when no customer is set, so none of its hours can be invoiced. */
  customer: { contactId: string; name: string } | null;
  isBillable: boolean;
  invoiced: FinanceAmount[];
  draft: FinanceAmount[];
  /** Only for a member who may read time. */
  unbilled?: UnbilledSum[];
  /** Costs not on an invoice yet; only for a member who may read bills or expense claims. */
  unbilledCosts?: FinanceAmount[];
  /** Only for a member who may read bills. */
  costs?: FinanceAmount[];
}

/** Why an installment that is due could not be drafted. */
export type InstallmentBlock = 'noCustomer' | 'notBillable' | 'noPrice' | 'noEntity';

/** One part of a project's fixed price; shapes mirror `rust/modules/books-sales/src/installments.rs`. */
export interface Installment {
  id: string;
  name: string;
  /** Decimal text; null for a percentage. */
  amount: string | null;
  percentage: string | null;
  /** What it invoices; null for a percentage while the project has no price. */
  total: string | null;
  /** `YYYY-MM-DD`; null when a milestone makes it due. */
  dueOn: string | null;
  milestoneId: string | null;
  /** Null for a date, and when the milestone was removed. */
  milestone: { id: string; name: string; dueOn: string | null; completed: boolean } | null;
  status: 'planned' | 'due' | 'invoiced';
  invoice: { id: string; invoiceNumber: string | null; status: string } | null;
  blockedReason: InstallmentBlock | null;
}

export interface InstallmentSchedule {
  projectId: string;
  /** The fixed price percentages are of; null when none is set. */
  price: string | null;
  currency: string;
  customer: { contactId: string; name: string } | null;
  isBillable: boolean;
  /** Soonest first. */
  installments: Installment[];
}

/** An `amount` or a `percentage`, due on `dueOn` or at `milestoneId`. */
export interface InstallmentInput {
  name: string;
  amount?: string;
  percentage?: string;
  dueOn?: string;
  milestoneId?: string;
}

const installmentsPath = (projectId: string) => `/accounting-projects/${encodeURIComponent(projectId)}/installments`;

export const timeBillingApi = {
  unbilled: (params: UnbilledParams = {}) =>
    weldbooksApi.get<DataEnvelope<UnbilledCustomer[]>>(`/accounting-time/unbilled${buildQuery({ ...params })}`),
  invoiceFromTime: (input: InvoiceFromTimeInput) =>
    weldbooksApi.post<DataEnvelope<InvoiceFromTime>>('/invoices/from-time', input),
  projectFinance: (projectId: string) =>
    weldbooksApi.get<DataEnvelope<ProjectFinance>>(`/accounting-projects/${encodeURIComponent(projectId)}/finance`),
  installments: (projectId: string) =>
    weldbooksApi.get<DataEnvelope<InstallmentSchedule>>(installmentsPath(projectId)),
  setProjectPrice: (projectId: string, price: string | null) =>
    weldbooksApi.put<DataEnvelope<InstallmentSchedule>>(installmentsPath(projectId), { price }),
  addInstallment: (projectId: string, input: InstallmentInput) =>
    weldbooksApi.post<DataEnvelope<{ id: string }>>(installmentsPath(projectId), input),
  updateInstallment: (projectId: string, id: string, input: InstallmentInput) =>
    weldbooksApi.put<DataEnvelope<{ id: string }>>(`${installmentsPath(projectId)}/${encodeURIComponent(id)}`, input),
  removeInstallment: (projectId: string, id: string) =>
    weldbooksApi.delete<void>(`${installmentsPath(projectId)}/${encodeURIComponent(id)}`),
  invoiceInstallment: (projectId: string, id: string) =>
    weldbooksApi.post<DataEnvelope<Invoice>>(`${installmentsPath(projectId)}/${encodeURIComponent(id)}/invoice`, {}),
};
