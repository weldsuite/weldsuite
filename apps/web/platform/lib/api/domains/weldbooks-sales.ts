/**
 * WeldBooks "send, quote and remind" client (phase 4a, Rust only: edition
 * features `books-invoice-email`, `books-quotes` and `books-reminders`):
 * e-mailing an invoice or a quote, revoking the public link, quotes and the
 * invoices made from them, the e-mail templates and the reminder workflow of
 * an entity, and reminders sent by hand or in bulk. Shapes mirror the handlers
 * in `rust/modules/books-sales/src/{delivery,quotes,reminders}*` and
 * `rust/modules/books/src/accounting_settings.rs`. Success answers `{ data }`.
 */
import { weldbooksApi } from '../weldbooks-client';
import type { Invoice } from './weldbooks';

export interface DataEnvelope<T> {
  data: T;
}

export interface PagedEnvelope<T> {
  data: T[];
  pagination: { totalCount: number; hasMore: boolean; cursor?: string | null };
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') qs.set(key, String(value));
  }
  const text = qs.toString();
  return text ? `?${text}` : '';
}

// ============================================================================
// Sending
// ============================================================================

/** The body of `POST /invoices/:id/email` and `POST /accounting-quotes/:id/email`. */
export interface SendEmailInput {
  /** 1 to 10 addresses. */
  to: string[];
  cc?: string[];
  /** Left out, the entity's template applies. */
  subject?: string;
  body?: string;
  attachPdf?: boolean;
  includeLink?: boolean;
}

/** What the server sent: the link is null when the e-mail went without one. */
export interface EmailDelivery {
  messageId: string;
  to: string[];
  cc?: string[];
  subject: string;
  link: string | null;
}

export type SentInvoice = Invoice & { delivery: EmailDelivery };

export interface SentQuote {
  id: string;
  status: string;
  sentAt: string | null;
  delivery: EmailDelivery;
}

export interface LinkRevoked {
  id: string;
  linkRevoked: true;
}

/** One entry of an invoice's `emailHistory`. */
export type EmailHistoryType =
  | 'sent'
  | 'reminder'
  | 'viewed'
  | 'bounced'
  | 'link'
  | 'link_revoked'
  // Online payment (phase 4b): the customer started paying, the provider reported a status, a refund or chargeback.
  | 'payment_started'
  | 'payment_status'
  | 'payment_reversed';

/** What a final notice claims (`claim_json` of the reminder module); amounts are decimal text. */
export interface ReminderClaimParts {
  principal?: string | number;
  costs?: string | number;
  interest?: string | number;
  /** What the notice asks to be paid. */
  total?: string | number;
  /** The collection costs fall due with this notice. */
  costsDue?: boolean;
  /** This is the 14-day notice a consumer gets before costs fall due. */
  isNotice?: boolean;
}

export type ReminderClaim = string | number | ReminderClaimParts;

export interface EmailHistoryEntry {
  type: EmailHistoryType;
  at: string;
  to?: string | string[];
  level?: number;
  messageId?: string;
  /** The public link of a `link` entry. */
  link?: string;
  error?: string;
  claim?: ReminderClaim;
  /** `payment_started`. */
  molliePaymentId?: string;
  /** `payment_started` and `payment_reversed`: decimal text. */
  amount?: string | number;
  /** `payment_status`. */
  status?: 'paid' | 'failed' | 'expired' | 'canceled' | 'pending' | 'authorized';
  /** `payment_status`: the Mollie method id. */
  method?: string;
  /** `payment_reversed`. */
  kind?: 'refund' | 'chargeback';
}

// ============================================================================
// Quotes
// ============================================================================

export const QUOTE_STATUSES = ['draft', 'sent', 'accepted', 'declined', 'expired', 'invoiced'] as const;
export type QuoteStatus = (typeof QUOTE_STATUSES)[number];

export interface QuoteRow {
  id: string;
  quoteNumber: string | null;
  name: string | null;
  contactId: string | null;
  contactName: string | null;
  total: string | null;
  currency: string | null;
  status: string;
  validUntil: string | null;
  sentAt: string | null;
  viewedAt: string | null;
  acceptedAt: string | null;
  invoiceIds: string[];
  /** The invoices made from the quote (Rust only, `books-contact-page`): number and status for a chip. */
  invoices?: Array<{ id: string; invoiceNumber: string | null; status: string }>;
}

/** A decimal the server sends as a string or a number, or leaves empty. */
export type DecimalValue = string | number | null;

export interface QuoteLine {
  id?: string;
  description: string;
  quantity?: DecimalValue;
  unitPrice: string | number;
  discountPercent?: DecimalValue;
  taxRate?: DecimalValue;
  unit?: string | null;
  taxRateId?: string | null;
  accountId?: string | null;
  productId?: string | null;
  lineTotal?: DecimalValue;
}

export interface QuoteInvoiceRef {
  id: string;
  invoiceNumber: string | null;
  status: string;
  type: string;
  total: string | null;
  subtotal: string | null;
  currency: string | null;
  issueDate: string | null;
  entityId: string | null;
}

export interface QuoteDetail extends QuoteRow {
  subtotal: string | null;
  discount: string | null;
  tax: string | null;
  validFrom: string | null;
  paymentTerms: string | null;
  termsAndConditions: string | null;
  notes: string | null;
  signedBy: string | null;
  signedAt: string | null;
  opportunityId: string | null;
  createdAt: string;
  updatedAt: string;
  lines: QuoteLine[];
  invoices: QuoteInvoiceRef[];
}

export interface QuoteListParams {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: string;
  contactId?: string;
}

export interface QuoteLineInput {
  description: string;
  quantity?: number;
  unitPrice: number;
  discountPercent?: number;
  taxRate?: number;
  unit?: string;
  taxRateId?: string;
  accountId?: string;
  productId?: string;
}

export interface QuoteInput {
  contactId: string;
  name: string;
  currency?: string;
  validFrom?: string;
  validUntil?: string;
  lines: QuoteLineInput[];
  /** `null` clears it on an update, as for the next two; left out, it stays. */
  notes?: string | null;
  paymentTerms?: string | null;
  termsAndConditions?: string | null;
  opportunityId?: string;
}

export interface InvoiceFromQuoteInput {
  /** The legal entity that invoices; left out, the selected one. */
  entityId?: string;
  /** 1 to 100: an advance invoice for that share. */
  percentage?: number;
}

// ============================================================================
// Invoices of a WeldCRM deal
// ============================================================================

export type DealInvoiceSourceKind = 'quote' | 'lines' | 'amount';

/** What a deal can be invoiced from, best first; `subtotal` is before tax, null when a line can't be read. */
export interface DealInvoiceSource {
  source: DealInvoiceSourceKind;
  quoteId?: string;
  quoteNumber?: string | null;
  name?: string | null;
  percentageLeft?: number;
  lineCount?: number;
  subtotal: string | null;
  currency: string | null;
}

export interface DealInvoice {
  id: string;
  invoiceNumber: string | null;
  type: string;
  status: string;
  total: string | null;
  balanceDue: string | null;
  currency: string | null;
  issueDate: string;
  dueDate: string | null;
  entityId: string;
  quoteId: string | null;
}

/** `GET /invoices/from-deal/:dealId`. */
export interface DealInvoices {
  /** Who is invoiced; `id` is null while the company or person is no WeldBooks contact yet. */
  contact: { id: string | null; name: string | null; email: string | null } | null;
  sources: DealInvoiceSource[];
  invoices: DealInvoice[];
}

export interface InvoiceFromDealInput {
  entityId?: string;
  source?: DealInvoiceSourceKind;
  quoteId?: string;
}

export type InvoiceFromDeal = Invoice & { entityId: string; opportunityId?: string; quoteId?: string };

export type InvoiceFromQuote = Invoice & { quoteId?: string; items?: unknown[] };

// ============================================================================
// Settings
// ============================================================================

export const EMAIL_TEMPLATE_KINDS = ['invoice', 'quote', 'reminder1', 'reminder2', 'reminder3', 'creditNote'] as const;
export type EmailTemplateKind = (typeof EMAIL_TEMPLATE_KINDS)[number];

export const EMAIL_TEMPLATE_LOCALES = ['nl', 'en'] as const;
export type EmailTemplateLocale = (typeof EMAIL_TEMPLATE_LOCALES)[number];

export interface EmailTemplate {
  subject: string;
  body: string;
  isDefault: boolean;
}

export interface EmailTemplatesSettings {
  entityId: string;
  kinds: string[];
  locales: string[];
  /** The placeholders a template may hold, such as `{{contact_name}}`. */
  placeholders: string[];
  templates: Partial<Record<string, Partial<Record<string, EmailTemplate>>>>;
}

/** `null` resets a template to the default. */
export type EmailTemplatesPatch = Partial<
  Record<string, Partial<Record<string, { subject: string; body: string } | null>>>
>;

export interface ReminderStep {
  level: number;
  daysAfterDue: number;
  /** Sent by the daily sweep; otherwise it is suggested in To process. */
  auto: boolean;
  /** The e-mail template of the step (`reminder1` to `reminder3`). */
  template: string;
  final: boolean;
}

export interface StatutoryCosts {
  enabled: boolean;
  interest: boolean;
  commercialRate: number;
  consumerRate: number;
}

export interface ReminderSettings {
  enabled: boolean;
  steps: ReminderStep[];
  statutoryCosts: StatutoryCosts;
  entityId: string;
  /** Only Dutch entities may claim the statutory collection costs (WIK). */
  statutoryAvailable: boolean;
  defaultRates?: { commercialRate: number; consumerRate: number };
}

/** The entity's small-business scheme (KOR) and the calendar year's turnover against its limit. */
export interface KorStatus {
  enabled: boolean;
  startDate: string | null;
  /** The first day VAT is charged again. */
  endDate: string | null;
  /** The entity's own limit; null for the legal one. */
  turnoverLimit: number | null;
  entityId: string;
  /** Only Dutch entities have the scheme. */
  available: boolean;
  /** On at the date asked for. */
  active: boolean;
  year: number;
  turnover: number;
  limit: number;
  defaultLimit: number;
  level: 'ok' | 'near' | 'over';
  crossedBy: { invoiceId: string; invoiceNumber: string | null; issueDate: string } | null;
}

export type KorPatch = Partial<Pick<KorStatus, 'enabled' | 'startDate' | 'endDate' | 'turnoverLimit'>>;

export interface KorStatusParams {
  /** The day to answer for; today when left out. */
  date?: string;
  exceptInvoiceId?: string;
}

/** The small-business scheme in other EU countries (EU-KOR): its settings, and the year's turnover against the limits. */
export interface EuKorStatus {
  entityId: string;
  /** Only Dutch companies have the setting. */
  available: boolean;
  active: boolean;
  /** Null while the company is not in the scheme. */
  startDate: string | null;
  /** The first day out of it. */
  endDate: string | null;
  year: number;
  /** In the whole EU, the Netherlands included. */
  turnover: number;
  /** In euros; null for a company with another base currency, whose turnover is not counted. */
  limit: number | null;
  level: KorStatus['level'];
  crossedBy: KorStatus['crossedBy'];
  countries: {
    country: string;
    /** The scheme is used in this country. */
    exempt: boolean;
    turnover: number;
    /** The country's own limit, when it was entered. */
    limit: number | null;
    level: KorStatus['level'];
  }[];
}

export interface EuKorPatch {
  startDate?: string | null;
  endDate?: string | null;
  countries?: { country: string; limit: number | null }[];
}

/** Why the VAT of a booked webshop document can't be added to the return. */
export type OrderVatReason = 'filed' | 'invoice' | 'written_off' | 'no_rate' | 'no_vat_number';

/** A booked webshop invoice or credit note whose VAT is missing from the VAT return; amounts in the base currency. */
export interface MissingOrderVat {
  id: string;
  number: string | null;
  type: 'invoice' | 'credit_note';
  date: string;
  taxableAmount: number;
  taxAmount: number;
  /** A sale to an EU business: no VAT, but in box 3b and the ICP. */
  reverseCharge: boolean;
  /** Null: it can be added. */
  reason: OrderVatReason | null;
}

/** The EU-KOR's turnover statement of a quarter; the company's own country comes first. */
export interface EuKorStatement {
  entityId: string;
  year: number;
  quarter: number;
  periodStart: string;
  periodEnd: string;
  /** The last day to file it. */
  dueDate: string;
  currency: string;
  /** The company was in the scheme in (part of) the quarter. */
  registered: boolean;
  filed: boolean;
  lines: { country: string; turnover: number }[];
  total: number;
  foreignCurrencies: string[];
}

export type OssSupply = 'goods' | 'services';

/** A VAT rate of another EU country, for a line under the One-Stop Shop; its id is the line's `taxRateId`. */
export interface OssRateOption {
  id: string;
  name: string;
  rate: string;
  country: string;
  category: 'standard' | 'reduced' | 'super_reduced';
  supply: OssSupply;
}

/** Where a company stands with the One-Stop Shop: registered or not, and its sales to EU consumers against the threshold. */
export interface OssStatus {
  entityId: string;
  /** Only companies in the EU have the scheme. */
  available: boolean;
  /** Registered on the date asked for. */
  registered: boolean;
  registeredFrom: string | null;
  year: number;
  turnover: number;
  previousTurnover: number;
  /** In euros; null for a company with another base currency, whose sales are not held against it. */
  limit: number | null;
  level: 'ok' | 'near' | 'over';
  crossedBy: { invoiceId: string; invoiceNumber: string | null; issueDate: string } | null;
  /** The rates of the country asked for; empty when the lines can't take them. */
  rates: OssRateOption[];
}

export interface OssStatusParams {
  /** The day to answer for; today when left out. */
  date?: string;
  exceptInvoiceId?: string;
  /** The customer's country. */
  country?: string;
}

export interface OssReturn {
  entityId: string;
  year: number;
  quarter: number;
  periodStart: string;
  periodEnd: string;
  dueDate: string;
  currency: string;
  registered: boolean;
  filed: boolean;
  lines: { country: string; supply: OssSupply; rate: number; taxable: number; tax: number }[];
  totals: { taxable: number; tax: number };
  /** What this quarter changes about earlier ones (credit notes, write-offs). */
  corrections: { year: number; quarter: number; country: string; taxable: number; tax: number }[];
  correctionTax: number;
  foreignCurrencies: string[];
  /** Booked webshop invoices whose VAT is not in the figures. */
  missingInvoices: { id: string; invoiceNumber: string | null }[];
}

export interface ReminderSettingsPatch {
  enabled?: boolean;
  steps?: ReminderStep[];
  statutoryCosts?: Partial<StatutoryCosts>;
}

// ============================================================================
// Reminders
// ============================================================================

export interface SentReminder {
  level: number;
  to: string | string[];
  messageId: string;
  subject: string;
  link: string | null;
  claim?: ReminderClaim;
}

export type RemindedInvoice = Invoice & { reminder: SentReminder };

export const REMIND_SKIP_REASONS = ['not_found', 'not_open', 'no_next_step', 'no_recipient', 'send_failed'] as const;
export type RemindSkipReason = (typeof REMIND_SKIP_REASONS)[number];

export interface BulkRemindResult {
  sent: Array<{
    invoiceIds: string[];
    level: number;
    to: string | string[];
    messageId: string;
    claim?: ReminderClaim;
  }>;
  skipped: Array<{ invoiceId: string; reason: string }>;
}

// ============================================================================
// API
// ============================================================================

export const salesApi = {
  emailInvoice: (id: string, input: SendEmailInput) =>
    weldbooksApi.post<DataEnvelope<SentInvoice>>(`/invoices/${encodeURIComponent(id)}/email`, input),
  revokeInvoiceLink: (id: string) =>
    weldbooksApi.delete<DataEnvelope<LinkRevoked>>(`/invoices/${encodeURIComponent(id)}/public-link`),
  remindInvoice: (id: string) =>
    weldbooksApi.post<DataEnvelope<RemindedInvoice>>(`/invoices/${encodeURIComponent(id)}/remind`, {}),
  remindBulk: (invoiceIds: string[]) =>
    weldbooksApi.post<DataEnvelope<BulkRemindResult>>('/invoices/remind-bulk', { invoiceIds }),
  setRemindersPaused: (id: string, paused: boolean) =>
    weldbooksApi.patch<DataEnvelope<Invoice>>(`/invoices/${encodeURIComponent(id)}/reminders`, { paused }),
  invoiceFromQuote: (quoteId: string, input: InvoiceFromQuoteInput) =>
    weldbooksApi.post<DataEnvelope<InvoiceFromQuote>>(`/invoices/from-quote/${encodeURIComponent(quoteId)}`, input),

  getDealInvoices: (dealId: string) =>
    weldbooksApi.get<DataEnvelope<DealInvoices>>(`/invoices/from-deal/${encodeURIComponent(dealId)}`),
  invoiceFromDeal: (dealId: string, input: InvoiceFromDealInput) =>
    weldbooksApi.post<DataEnvelope<InvoiceFromDeal>>(`/invoices/from-deal/${encodeURIComponent(dealId)}`, input),

  listQuotes: (params: QuoteListParams = {}) =>
    weldbooksApi.get<PagedEnvelope<QuoteRow>>(`/accounting-quotes${buildQuery({ ...params })}`),
  getQuote: (id: string) => weldbooksApi.get<DataEnvelope<QuoteDetail>>(`/accounting-quotes/${encodeURIComponent(id)}`),
  createQuote: (input: QuoteInput) => weldbooksApi.post<DataEnvelope<QuoteDetail>>('/accounting-quotes', input),
  updateQuote: (id: string, input: QuoteInput) =>
    weldbooksApi.put<DataEnvelope<QuoteDetail>>(`/accounting-quotes/${encodeURIComponent(id)}`, input),
  deleteQuote: (id: string) =>
    weldbooksApi.delete<DataEnvelope<{ message: string }>>(`/accounting-quotes/${encodeURIComponent(id)}`),
  emailQuote: (id: string, input: SendEmailInput) =>
    weldbooksApi.post<DataEnvelope<SentQuote>>(`/accounting-quotes/${encodeURIComponent(id)}/email`, input),
  revokeQuoteLink: (id: string) =>
    weldbooksApi.delete<DataEnvelope<LinkRevoked>>(`/accounting-quotes/${encodeURIComponent(id)}/public-link`),

  getEmailTemplates: () => weldbooksApi.get<DataEnvelope<EmailTemplatesSettings>>('/accounting-settings/email-templates'),
  updateEmailTemplates: (templates: EmailTemplatesPatch) =>
    weldbooksApi.patch<DataEnvelope<EmailTemplatesSettings>>('/accounting-settings/email-templates', { templates }),
  getKor: (params: KorStatusParams = {}) =>
    weldbooksApi.get<DataEnvelope<KorStatus>>(`/accounting-settings/kor${buildQuery({ ...params })}`),
  updateKor: (patch: KorPatch) => weldbooksApi.patch<DataEnvelope<KorStatus>>('/accounting-settings/kor', patch),
  getMissingOrderVat: () => weldbooksApi.get<DataEnvelope<{ documents: MissingOrderVat[] }>>('/vat-returns/order-vat'),
  addMissingOrderVat: () =>
    weldbooksApi.post<DataEnvelope<{ added: number; documents: MissingOrderVat[] }>>('/vat-returns/order-vat', {}),
  getEuKor: () => weldbooksApi.get<DataEnvelope<EuKorStatus>>('/accounting-settings/eu-kor'),
  updateEuKor: (patch: EuKorPatch) => weldbooksApi.patch<DataEnvelope<EuKorStatus>>('/accounting-settings/eu-kor', patch),
  getEuKorStatement: (year: number, quarter: number) =>
    weldbooksApi.get<DataEnvelope<EuKorStatement>>(`/vat-returns/eu-kor${buildQuery({ year, quarter })}`),
  markEuKorFiled: (input: { year: number; quarter: number; filed: boolean }) =>
    weldbooksApi.post<DataEnvelope<EuKorStatement>>('/vat-returns/eu-kor/mark-filed', input),
  getOss: (params: OssStatusParams = {}) =>
    weldbooksApi.get<DataEnvelope<OssStatus>>(`/accounting-settings/oss${buildQuery({ ...params })}`),
  getOssReturn: (year: number, quarter: number) =>
    weldbooksApi.get<DataEnvelope<OssReturn>>(`/vat-returns/oss${buildQuery({ year, quarter })}`),
  markOssFiled: (input: { year: number; quarter: number; filed: boolean }) =>
    weldbooksApi.post<DataEnvelope<OssReturn>>('/vat-returns/oss/mark-filed', input),
  getReminderSettings: () => weldbooksApi.get<DataEnvelope<ReminderSettings>>('/accounting-settings/reminders'),
  updateReminderSettings: (patch: ReminderSettingsPatch) =>
    weldbooksApi.patch<DataEnvelope<ReminderSettings>>('/accounting-settings/reminders', patch),
};
