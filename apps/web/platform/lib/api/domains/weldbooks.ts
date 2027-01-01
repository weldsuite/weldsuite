import { weldbooksApi } from '../weldbooks-client';
import type { EmailHistoryEntry } from './weldbooks-sales';
import type { PostalAddress } from '@/components/address/postal-address';
import type { StoredAccountingAddress } from '@/lib/weldbooks/address';
import type { BrFiscalView } from '@/lib/weldbooks/br-contact';
import type { WeekFiscalYearConfig } from '@/lib/weldbooks/fiscal-year';
import type { JurisdictionSummary } from '@/lib/weldbooks/jurisdiction';
import type { UsAccountingMethod } from '@/lib/weldbooks/us-entity';
import type { AnnualReport, AnnualReportFiled, AnnualReportPatch, FilingStatus, TaxFiled } from '@/lib/weldbooks/annual-report-model';
import type {
  CreateInvoiceTemplateInput,
  InvoiceTemplate,
  UpdateInvoiceTemplateInput,
} from '@weldsuite/books-domain/invoice-template/schema';
import type {
  AgedReport,
  BalanceSheetReport,
  CashFlowReport,
  GeneralLedgerReport,
  ProfitLossReport,
  ReportFormat,
  ReportName,
  ReportPrintDocument,
  ReportQuery,
  TaxWorksheet,
  TrialBalanceReport,
} from '@/lib/weldbooks/report-types';

// ============================================================================
// Types
// ============================================================================

/** Lock dates on an entity, as `YYYY-MM-DD` or null. */
export interface EntityLockDates {
  salesLockDate: string | null;
  purchaseLockDate: string | null;
  taxLockDate: string | null;
  periodLockDate: string | null;
  hardLockDate: string | null;
}

export interface AccountingEntity extends Partial<EntityLockDates> {
  id: string;
  name: string;
  legalName?: string | null;
  /** US: sole_proprietorship | single_member_llc | multi_member_llc | partnership | s_corp | c_corp | nonprofit. */
  entityType?: string | null;
  /** US: how the IRS taxes the entity (sole_proprietor | disregarded | partnership | s_corp | c_corp | exempt). */
  taxClassification?: string | null;
  /** US: doing-business-as name. */
  dba?: string | null;
  /** US: default basis of the entity's reports; null = the workspace setting. */
  accountingMethod?: UsAccountingMethod | null;
  jurisdictionCode: string;
  baseCurrency: string;
  locale?: string | null;
  timezone?: string | null;
  fiscalYearStart?: number | null;
  /** US: a 52-53-week fiscal year; null for a month-based one. */
  fiscalYearConfig?: WeekFiscalYearConfig | null;
  /** US: an SSN is stored (encrypted); only its last four digits are ever returned. NL: a sole trader's omzetbelastingnummer, of which only the suffix (`B01`) is. */
  hasSsn?: boolean;
  ssnLast4?: string | null;
  hasSalesTaxCredentials?: boolean;
  /** The entity has finalized transactions (posted entries, issued documents, payments, filed VAT returns). */
  hasPostings?: boolean;
  /** Fiscal periods have been generated for the entity. */
  hasFiscalPeriods?: boolean;
  /** Base currency and jurisdiction can no longer change (there are postings). */
  baseSettingsLocked?: boolean;
  /** The fiscal-year start can no longer change (postings or generated periods). */
  fiscalYearLocked?: boolean;
  isDefault?: boolean | null;
  isActive?: boolean | null;
  address?: StoredAccountingAddress | null;
  contact?: { email?: string; phone?: string; website?: string } | null;
  bankDetails?: {
    iban?: string;
    bic?: string;
    accountNumber?: string;
    routingNumber?: string;
    bankName?: string;
  } | null;
  taxIdentifiers?: {
    vatNumber?: string;
    registrationNumber?: string;
    einOrSsn?: string;
    other?: Record<string, string>;
  } | null;
  branding?: {
    logoUrl?: string;
    primaryColor?: string;
    accentColor?: string;
    footerText?: string;
    paymentInstructions?: string;
    termsAndConditions?: string;
  } | null;
  jurisdictionSettings?: Record<string, unknown> | null;
}

export interface UpdateAccountingEntityInput {
  name?: string;
  legalName?: string;
  entityType?: string;
  /** US: checked against the entity type; defaults from it. */
  taxClassification?: string;
  dba?: string | null;
  /** US: `null` falls back to the workspace setting. */
  accountingMethod?: UsAccountingMethod | null;
  address?: PostalAddress;
  contact?: { email?: string; phone?: string; website?: string };
  bankDetails?: {
    iban?: string;
    bic?: string;
    accountNumber?: string;
    routingNumber?: string;
    bankName?: string;
  };
  taxIdentifiers?: { vatNumber?: string; registrationNumber?: string; einOrSsn?: string };
  /** Logo, colours and document texts of invoices; replaced as a whole. */
  branding?: AccountingEntity['branding'];
  /** US: Social Security number of a sole proprietor without an EIN. NL: a sole trader's omzetbelastingnummer. Write-only; `null` clears it. */
  ssn?: string | null;
  fiscalYearStart?: number;
  /** US: a 52-53-week year; `null` returns to the month-based year of `fiscalYearStart`. */
  fiscalYearConfig?: WeekFiscalYearConfig | null;
  locale?: string;
  timezone?: string;
  jurisdictionSettings?: Record<string, unknown>;
}

/** An entity as the update returns it. */
export interface UpdateAccountingEntityResult extends AccountingEntity {
  /** The tax classification changed the return the entity files: its accounts still point at the old return's lines. */
  taxLineRemapNeeded?: boolean;
}

export interface CreateAccountingEntityInput extends UpdateAccountingEntityInput {
  name: string;
  jurisdictionCode: string;
  baseCurrency?: string;
  isDefault?: boolean;
  seedDefaults?: boolean;
}

export interface ApplyTaxLinesInput {
  /** Also replace lines set by hand on the entity's current return. */
  overwrite?: boolean;
  taxYear?: number;
}

export interface TaxLineChange {
  accountId: string;
  code: string;
  name: string;
  from: string | null;
  to: string | null;
}

export interface ApplyTaxLinesResult {
  form: string;
  formLabel: string;
  taxYear: number;
  updated: number;
  unchanged: number;
  /** Accounts mapped by hand to a line of the current return, left alone. */
  keptOverrides: number;
  changes: TaxLineChange[];
  /** Accounts that still have no line (no default exists for them). */
  unmapped: Array<{ accountId: string; code: string; name: string }>;
}

/** A line of the income-tax return of the entity's classification. */
export interface TaxLineDef {
  /** `<form>.<line key>`, e.g. `sch_c.8`. */
  code: string;
  form: string;
  /** Line number as printed on the form. */
  line: string;
  label: string;
  section: string;
}

export interface TaxLineCatalog {
  form: string;
  /** e.g. `Form 1120-S` */
  formLabel: string;
  taxYear: number;
  sections: Array<{ key: string; label: string }>;
  lines: TaxLineDef[];
}

export type DimensionKind = 'class' | 'location';

export interface DimensionValue {
  id: string;
  entityId: string;
  dimension: DimensionKind;
  name: string;
  code: string | null;
  parentId: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CreateDimensionValueInput {
  dimension: DimensionKind;
  name: string;
  code?: string | null;
  parentId?: string | null;
  isActive?: boolean;
}

export type UpdateDimensionValueInput = Partial<Omit<CreateDimensionValueInput, 'dimension'>>;

export interface DimensionValueFilters {
  dimension?: DimensionKind;
  isActive?: boolean;
  parentId?: string;
  search?: string;
  limit?: number;
  cursor?: string;
}

export interface UpdateLockDatesInput {
  salesLockDate?: string | null;
  purchaseLockDate?: string | null;
  taxLockDate?: string | null;
  periodLockDate?: string | null;
  /** Can only move forward; never null. */
  hardLockDate?: string;
}

export type NumberSequenceType = 'invoice' | 'creditNote' | 'bill' | 'journal';

/** One numbered series of an entity's documents. */
export interface NumberSequence {
  sequenceType: NumberSequenceType;
  prefix: string;
  /** The number the next document gets; it only moves forward. */
  nextValue: number;
  /** Minimum digits, zero-padded. */
  padding: number;
  /** The next document's number as printed, e.g. `INV-0042`. */
  nextNumber: string;
}

export interface NumberSequenceUpdate {
  sequenceType: NumberSequenceType;
  prefix?: string;
  nextValue?: number;
  padding?: number;
}

export type LockType = 'sales' | 'purchase' | 'tax' | 'period';

export interface LockDateException {
  id: string;
  entityId: string;
  lockType: LockType;
  userId: string | null;
  endsAt: string;
  reason: string;
  createdAt: string;
  createdBy: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
}

export interface CreateLockExceptionInput {
  lockType: LockType;
  userId?: string | null;
  /** ISO datetime, in the future and at most 30 days out. */
  endsAt: string;
  reason: string;
}

export interface PostingCatchUpResult {
  dryRun: boolean;
  invoices: number;
  bills: number;
  payments: number;
  bankTransactions: number;
  taxLines: number;
  skipped: Array<{ type: string; id: string; number: string | null; reason: string }>;
}

export type PaymentMethod =
  | 'check'
  | 'ach'
  | 'wire'
  | 'credit_card'
  | 'debit_card'
  | 'cash'
  | 'third_party_network'
  | 'bank_transfer'
  | 'direct_debit'
  | 'ideal'
  | 'other';

export interface PaymentAllocationInput {
  invoiceId?: string;
  billId?: string;
  amount: string;
}

export interface RecordInvoicePaymentInput {
  amount: string;
  date: string;
  paymentMethod: PaymentMethod;
  checkNumber?: string;
  reference?: string;
  /** Foreign-currency invoice: the rate of the payment (foreign units per base unit); left out = the rate of the payment date. */
  exchangeRate?: string;
}

export interface CreatePaymentInput {
  type: 'received' | 'made' | (string & {});
  amount: string;
  date: string;
  contactId: string;
  paymentMethod: PaymentMethod;
  checkNumber?: string;
  reference?: string;
  bankAccountId?: string;
  invoiceId?: string;
  billId?: string;
  /** One payment covering several invoices or bills. */
  allocations?: PaymentAllocationInput[];
}

export interface Dashboard {
  /** The entity's base currency: every figure below is in it. */
  currency?: string;
  /** Ledger P&L (net of VAT, manual journals included). */
  revenue: { month: string; year: string; invoiceCount: number };
  expenses: { month: string; year: string };
  profit: { month: string; year: string };
  /** Posted documents in base currency, credit notes subtracted; overdue leaves credit notes out. */
  receivables: { outstanding: string; outstandingCount: number; overdue: string; overdueCount: number; aging?: DashboardAging };
  payables: { outstanding: string; outstandingCount: number; overdue?: string; overdueCount?: number; aging?: DashboardAging };
  bankAccounts: Array<{ id: string; name: string; iban: string | null; currentBalance: string | null; currency: string | null }>;
  /** The ledger balance of the money accounts (bank, cash); absent on an older API. */
  cashBalance?: string;
  recentPayments: Payment[];
  upcomingDue: Array<{ id: string; invoiceNumber: string | null; contactName: string | null; dueDate: string; balanceDue: string | null }>;
  pendingDocuments: number;
  monthlyRevenue: Array<{ month: string; total: string }>;
  /** Ledger revenue, expenses and net profit for the last 24 months, oldest first (absent on older API versions). */
  monthlyTrend?: Array<{ month: string; revenue: string; expenses: string; profit: string }>;
}

export type DashboardAgingBucket = 'current' | '1-30' | '31-60' | '61-90' | '90+';
/** Open balance per days-past-due bucket, as in the aged receivables / payables report. */
export type DashboardAging = Record<DashboardAgingBucket, { total: string; count: number }>;

export interface Settings {
  id: string;
  fiscalYearStart: number | null;
  defaultCurrency: string | null;
  country: string | null;
  accountingMethod: string | null;
  defaultPaymentTermsDays: number | null;
  invoiceNumberPrefix: string | null;
  invoiceNumberNext: number | null;
  billNumberPrefix: string | null;
  billNumberNext: number | null;
  creditNoteNumberPrefix: string | null;
  creditNoteNumberNext: number | null;
  journalNumberPrefix: string | null;
  journalNumberNext: number | null;
  companyDetails: Record<string, unknown> | null;
  taxSettings: Record<string, unknown> | null;
  emailSettings: Record<string, unknown> | null;
  invoiceTemplateSettings: Record<string, unknown> | null;
  digipoortSettings: Record<string, unknown> | null;
}

export interface Account {
  id: string;
  code: string;
  name: string;
  description: string | null;
  type: string;
  subtype: string | null;
  parentAccountId: string | null;
  currency: string | null;
  isActive: boolean | null;
  isSystemAccount: boolean | null;
  openingBalance: string | null;
  currentBalance: string | null;
  normalSide: string;
  /** US: line of the entity's income-tax return (`sch_c.8`, `f1120s.16`, ...). */
  taxLine?: string | null;
  /** US: default 1099 box for payments booked here (`nec_1`, `misc_1`, ... or `omit`). */
  form1099Box?: string | null;
}

/** One posted journal line of an account (`GET /gl-accounts/:id/transactions`); the API gives no running balance. */
export interface AccountTransaction {
  id: string;
  journalEntryId: string;
  description: string | null;
  debit: string | null;
  credit: string | null;
  contactId: string | null;
  entryNumber: string | null;
  entryDate: string;
  entryDescription: string | null;
  sourceType: string | null;
}

/** What a contact owes us (`receivable`) and what we owe them (`payable`), in the entity's base currency. */
export interface ContactBalance {
  receivable: { totalOutstanding: string; totalOverdue: string };
  payable: { totalOutstanding: string; totalOverdue: string };
}

export interface TaxRate {
  id: string;
  name: string;
  /** numeric(7,4) as a string, e.g. "8.8750". */
  rate: string;
  type: string;
  jurisdictionCode: string;
  /** Generic category: standard | reduced | zero | exempt | reverse_charge | … */
  taxCategoryCode: string | null;
  /** Jurisdiction-specific codes (NL rubriek, IN component, …). */
  jurisdictionMetadata: Record<string, unknown> | null;
  isDefault: boolean | null;
  isActive: boolean | null;
  description: string | null;
  ledgerAccountId: string | null;
}

/** Whether an accounting contact is a business or an individual: the CRM company or person it wraps. */
export type ContactKind = 'company' | 'person';

/** The contact person of a company contact: a CRM person, the company's billing contact. */
export interface ContactPerson {
  personId: string;
  /** Whether WeldCRM shows this person. */
  inCrm?: boolean | null;
  name: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
}

export interface Customer {
  id: string;
  type?: string | null;
  role: string;
  /** null for contacts from before contacts wrapped a CRM identity; their first save sets it. */
  kind?: ContactKind | null;
  /** The CRM company this contact is (kind 'company'). */
  companyId?: string | null;
  /** The CRM person this contact is (kind 'person'). */
  personId?: string | null;
  /** Whether WeldCRM shows that company or person: off for one made in WeldBooks until someone adds it. */
  inCrm?: boolean | null;
  contactPerson?: ContactPerson | null;
  name: string;
  companyName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
  phone?: string | null;
  vatNumber?: string | null;
  registrationNumber?: string | null;
  iban?: string | null;
  bic?: string | null;
  /** Where e-invoices for this contact go, `scheme:value` (Rust only, `books-peppol`). */
  peppolId?: string | null;
  currency?: string | null;
  billingAddress?: StoredAccountingAddress | null;
  shippingAddress?: StoredAccountingAddress | null;
  paymentTermsDays?: number | null;
  notes?: string | null;
  /** Brazil: municipal registration, municipality, ICMS / Simples status, the CPF of a person. */
  brFiscal?: BrFiscalView | null;
  outstandingBalance?: string | null;
  /** `active` or `archived`; an archived contact is hidden from lists and pickers. */
  status?: string | null;
  archivedAt?: string | null;
  createdAt?: string;
}

export interface Invoice {
  id: string;
  /** The invoice template (invoice designer) it prints with; null uses the entity's default, else the built-in layout. */
  templateId?: string | null;
  invoiceNumber: string | null;
  type: string;
  status: string;
  contactId: string;
  contactName: string | null;
  contactEmail: string | null;
  issueDate: string;
  dueDate: string;
  currency: string | null;
  /** Foreign units per base unit; null while a foreign-currency draft has no rate yet. */
  exchangeRate?: string | null;
  subtotal: string | null;
  taxTotal: string | null;
  total: string | null;
  amountPaid: string | null;
  balanceDue: string | null;
  /** The WeldCommerce order the invoice was made from, when it came from one. */
  commerceOrderId?: string | null;
  reference: string | null;
  notes: string | null;
  internalNotes: string | null;
  createdAt: string;
  /** When the invoice was sent or e-mailed. */
  sentAt?: string | null;
  /** When the customer first opened the public page (Rust only, `books-invoice-email`). */
  viewedAt?: string | null;
  /**
   * Phase 4 fields (Rust only): left out of the JSON while they hold their default, so each is optional.
   * The WeldCRM quote the invoice was made from.
   */
  quoteId?: string | null;
  /** How many payment reminders went out (0 or absent: none). */
  reminderLevel?: number;
  lastRemindedAt?: string | null;
  /** Reminders are held for this invoice. */
  remindersPaused?: boolean;
  /** Sends, reminders, views and bounces, oldest first. */
  emailHistory?: EmailHistoryEntry[] | null;
  attachmentKeys?: string[] | null;
  billingAddress?: StoredAccountingAddress | null;
  shippingAddress?: StoredAccountingAddress | null;
  taxBreakdown?: Array<{
    taxRateId: string;
    taxRateName: string;
    taxRate: number;
    taxableAmount: number;
    taxAmount: number;
    component?: string;
    accountRole?: string;
  }> | null;
}

export interface InvoiceDetail extends Invoice {
  items: InvoiceItem[];
  payments: Payment[];
  /** Credit notes issued against this invoice (empty on a credit note). */
  creditNotes?: Array<{ id: string; invoiceNumber: string | null; status: string; issueDate: string; total: string | null }>;
}

interface InvoiceItem {
  id: string;
  invoiceId: string;
  description: string;
  quantity: string | null;
  unitPrice: string;
  unit: string | null;
  discountPercent: string | null;
  taxRateId: string | null;
  taxRate: string | null;
  taxAmount: string | null;
  lineTotal: string | null;
  lineTotalWithTax: string | null;
  accountId: string | null;
  sortOrder: number | null;
}

export interface Bill {
  id: string;
  billNumber: string | null;
  type: string;
  status: string;
  contactId: string;
  contactName: string | null;
  issueDate: string;
  dueDate: string;
  currency: string | null;
  /** Foreign units per base unit; null while a foreign-currency draft has no rate yet. */
  exchangeRate?: string | null;
  subtotal: string | null;
  taxTotal: string | null;
  total: string | null;
  amountPaid: string | null;
  balanceDue: string | null;
  externalReference: string | null;
  /** The inbox document the bill was created from, when it came from one. */
  sourceDocumentId?: string | null;
  approvalStatus: string | null;
  notes: string | null;
  internalNotes: string | null;
  createdAt: string;
  attachmentKeys?: string[] | null;
  vendorAddress?: StoredAccountingAddress | null;
}

export interface BillDetail extends Bill {
  items: BillItem[];
}

interface BillItem {
  id: string;
  billId: string;
  description: string;
  quantity: string | null;
  unitPrice: string;
  unit: string | null;
  discountPercent: string | null;
  taxRateId: string | null;
  taxRate: string | null;
  taxAmount: string | null;
  lineTotal: string | null;
  lineTotalWithTax: string | null;
  accountId: string | null;
  sortOrder: number | null;
}

export interface JournalEntry {
  id: string;
  entryNumber: string | null;
  date: string;
  status: string;
  description: string | null;
  totalDebit: string | null;
  totalCredit: string | null;
  sourceType: string | null;
  /** The document that posted the entry (invoice, bill, payment…); such an entry is corrected through it. */
  sourceId?: string | null;
  isAutomatic: boolean | null;
  /** Rust only (`books-questions`): the accountant's review mark. Absent while the entry is not reviewed. */
  reviewedAt?: string | null;
  reviewedBy?: string | null;
}

export interface JournalLine {
  id: string;
  journalEntryId: string;
  accountId: string;
  description: string | null;
  debit: string | null;
  credit: string | null;
  taxRateId: string | null;
  taxAmount: string | null;
  contactId: string | null;
  currency: string | null;
  reconciled: boolean | null;
  sortOrder: number | null;
}

export interface JournalEntryDetail extends JournalEntry {
  lines: JournalLine[];
}

export interface BankAccount {
  id: string;
  entityId?: string;
  name: string;
  iban: string | null;
  bic?: string | null;
  bankName: string | null;
  accountHolderName?: string | null;
  currentBalance: string | null;
  currency: string | null;
  ledgerAccountId?: string | null;
  isDefault?: boolean | null;
  isActive: boolean | null;
  autoReconcile?: boolean | null;
  lastImportDate?: string | null;
  lastImportBalance?: string | null;
}

export interface BankTransaction {
  id: string;
  bankAccountId: string;
  date: string;
  valueDate?: string | null;
  description: string | null;
  amount: string;
  runningBalance?: string | null;
  counterpartyName: string | null;
  counterpartyIban: string | null;
  counterpartyBic?: string | null;
  reference: string | null;
  transactionCode?: string | null;
  endToEndId?: string | null;
  mandateId?: string | null;
  status: string;
  reconciliationType?: string | null;
  reconciledInvoiceId?: string | null;
  reconciledBillId?: string | null;
  categoryAccountId?: string | null;
  contactId?: string | null;
  journalEntryId?: string | null;
}

export interface ReconciliationRuleCondition {
  /** `direction` and `bankAccountId` are Rust only (`books-bank-processing`). */
  field: 'description' | 'counterpartyName' | 'counterpartyIban' | 'amount' | 'reference' | 'direction' | 'bankAccountId';
  operator: 'contains' | 'equals' | 'starts_with' | 'ends_with' | 'greater_than' | 'less_than' | 'between';
  value: string | number;
  value2?: number;
}

interface ReconciliationRuleActions {
  categoryAccountId?: string;
  taxRateId?: string;
  contactId?: string;
  description?: string;
}

export interface ReconciliationRule {
  id: string;
  entityId?: string;
  name: string;
  priority: number;
  isActive: boolean;
  matchMode: 'all' | 'any';
  conditions: ReconciliationRuleCondition[];
  actions: ReconciliationRuleActions;
  matchCount: number;
  lastMatchedAt?: string | null;
  createdBy?: string | null;
}

export interface VatReturn {
  id: string;
  periodType: string;
  periodStart: string;
  periodEnd: string;
  periodLabel: string | null;
  status: string;
  rubrieken: Record<string, number> | null;
  correctionOfId?: string | null;
  suppletieDeadline?: string | null;
  filingReference?: string | null;
  filedAt?: string | null;
  filedBy?: string | null;
  notes?: string | null;
  /** `rejected`: why the Belastingdienst refused it, and when. The return can be filed again. */
  rejectionReason?: string | null;
  rejectedAt?: string | null;
  /** What Digipoort answered when the return was sent (`environment`: `preprod` or `production`). */
  digipoortResponse?: { environment?: 'preprod' | 'production' } | null;
}

export interface IcpDeclaration {
  id: string;
  periodType: string;
  periodStart: string;
  periodEnd: string;
  periodLabel: string | null;
  status: string;
  totalAmount: string;
  filingReference?: string | null;
  notes?: string | null;
  rejectionReason?: string | null;
  rejectedAt?: string | null;
  digipoortResponse?: { environment?: 'preprod' | 'production' } | null;
}

interface IcpLine {
  id: string;
  contactId: string | null;
  vatNumber: string;
  countryCode: string;
  supplyType: string;
  amount: string;
}

export interface IcpDeclarationDetail extends IcpDeclaration {
  lines: IcpLine[];
}

export interface Document {
  id: string;
  type: string;
  fileName: string;
  fileKey: string;
  source: string;
  status: string;
  ocrResult: Record<string, unknown> | null;
  matchedContactId: string | null;
  linkedEntityType: string | null;
  linkedEntityId: string | null;
  createdAt: string;
}

export interface Payment {
  id: string;
  type: string;
  amount: string;
  date: string;
  paymentMethod: string | null;
  checkNumber?: string | null;
  reference: string | null;
  invoiceId: string | null;
  billId: string | null;
  contactId: string;
  /** The bank line the payment is matched to, if any. */
  bankTransactionId?: string | null;
}

export interface RecurringInvoiceTemplateItem {
  description: string;
  quantity: number;
  unitPrice: number;
  unit?: string;
  taxRateId?: string;
  accountId?: string;
}

export interface RecurringInvoiceTemplateData {
  items?: RecurringInvoiceTemplateItem[];
  notes?: string;
  internalNotes?: string;
  paymentTermsDays?: number;
  revenueAccountId?: string;
  reference?: string;
  currency?: string;
}

export interface RecurringInvoice {
  id: string;
  name: string | null;
  contactId: string;
  frequency: string;
  dayOfMonth: number | null;
  nextIssueDate: string;
  endDate: string | null;
  status: string;
  templateData: RecurringInvoiceTemplateData | null;
  autoSend: boolean | null;
  autoFinalize: boolean | null;
  generatedCount: number | null;
  lastGeneratedAt: string | null;
  lastGeneratedInvoiceId: string | null;
}

interface ApiResponse<T> {
  success: boolean;
  data: T;
}

interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: { page: number; pageSize: number; totalCount: number; totalPages: number; hasMore: boolean };
}

/** Cursor-paginated list (dimension values): `{ data, pagination: { totalCount, hasMore, cursor } }`. */
interface CursorListResponse<T> {
  data: T[];
  pagination: { totalCount: number; hasMore: boolean; cursor: string | null };
}

/** One date coming up in the books. `title` and `reference` are data (a customer, a number, a US filing). */
export interface DueDateItem {
  kind: 'invoice' | 'vat_return' | 'oss_return' | 'eu_kor_return' | 'tax';
  /** Null for a VAT period nobody calculated yet. */
  id: string | null;
  title: string | null;
  reference: string | null;
  amount: string | null;
  currency: string | null;
  /** VAT and OSS returns only, as are the period's first and last day (YYYY-MM-DD). */
  periodType: 'monthly' | 'quarterly' | 'yearly' | null;
  periodStart: string | null;
  periodEnd: string | null;
  /** YYYY-MM-DD. */
  dueDate: string;
  overdue: boolean;
}

/** What falls due in the books from today through `until` (`GET /accounting-due-dates`), and what is late. */
export interface DueDates {
  today: string;
  until: string;
  /** Late sales invoices as one figure; null without any, or when the caller may not read invoices. */
  overdueInvoices: { count: number; amount: string | null; currency: string; oldestDueDate: string } | null;
  items: DueDateItem[];
}

/** What needs a person in the books, one entry per kind, most urgent first (`GET /accounting-todo`). */
export const TODO_KINDS = [
  'vat_return',
  'bank_feeds',
  /** Open questions to or from the accountant (`books-questions`; asked to the caller, or for an accountant every open one of the entity). */
  'questions',
  'invoices_overdue',
  /** The last e-mail of an invoice bounced or failed (`books-invoice-email`, needs `invoices:read`). */
  'invoices_undelivered',
  'bills_due',
  'bills_to_approve',
  'documents',
  'duplicates',
  'bank_lines',
  'unapplied_credit',
  /** Bank lines booked to an expense with VAT but without a document (`books-receipts`, needs `reports:read`; not part of `total`). */
  'missing_receipts',
] as const;

export type TodoKind = (typeof TODO_KINDS)[number];

export type TodoSeverity = 'info' | 'warning' | 'danger';

/** The count behind one kind; `amount` is null for kinds that count things, not money. */
export interface TodoKindSummary {
  count: number;
  amount: string | null;
  currency?: string;
  mixedCurrency?: boolean;
}

export interface TodoSummary {
  total: number;
  currency: string;
  /** A kind the caller may not read is absent. */
  kinds: Partial<Record<TodoKind, TodoKindSummary>>;
}

/** One thing to do. `title` and `subtitle` are data (counterparty, number); `hint` is a code to translate. */
export interface TodoItem {
  kind: TodoKind;
  objectType: string;
  objectId: string;
  title: string | null;
  subtitle: string | null;
  amount: string | null;
  currency: string | null;
  date: string | null;
  dueDate: string | null;
  severity: TodoSeverity;
  hint: string | null;
}

// ============================================================================
// API Methods
// ============================================================================

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  for (const [key, val] of Object.entries(params)) {
    if (val !== undefined && val !== null && val !== '') qs.set(key, String(val));
  }
  const str = qs.toString();
  return str ? `?${str}` : '';
}

/** Query string of a report request; empty values are left out. */
export function reportQueryString(query: ReportQuery, format?: ReportFormat): string {
  return buildQuery({ ...query, format: format && format !== 'json' ? format : undefined });
}

function getReport<T>(name: ReportName, query: ReportQuery = {}) {
  return weldbooksApi.get<ApiResponse<T>>(`/accounting-reports/${name}${reportQueryString(query)}`);
}

export const accountingApi = {
  // Dashboard
  getDashboard: () => weldbooksApi.get<ApiResponse<Dashboard>>('/accounting-dashboard'),

  // The dates coming up: invoices due, VAT returns, US tax deadlines
  getDueDates: (days: number) => weldbooksApi.get<ApiResponse<DueDates>>(`/accounting-due-dates${buildQuery({ days })}`),

  // To process (edition feature `books-todo`)
  getTodoSummary: () => weldbooksApi.get<ApiResponse<TodoSummary>>('/accounting-todo/summary'),
  listTodo: (params: { kind: TodoKind; cursor?: string | null; limit?: number }) =>
    weldbooksApi.get<CursorListResponse<TodoItem>>(`/accounting-todo${buildQuery(params)}`),

  // Settings
  getSettings: () => weldbooksApi.get<ApiResponse<Settings>>('/accounting-settings'),
  updateSettings: (data: Partial<Settings>) => weldbooksApi.patch<ApiResponse<Settings>>('/accounting-settings', data),
  seedWorkflows: () => weldbooksApi.post<ApiResponse<{ templatesCreated: number }>>('/accounting-settings/seed-workflows'),
  registerInbox: (email: string) => weldbooksApi.post<ApiResponse<{ email: string; accountId: string }>>('/accounting-settings/inbox', { email }),
  getExchangeRates: () =>
    weldbooksApi.get<
      ApiResponse<{
        rates: Record<string, number>;
        currencies: Array<{ code: string; name: string; symbol: string }>;
        baseCurrency: string;
      }>
    >('/accounting-settings/exchange-rates'),
  getExchangeRate: (from: string, to: string) =>
    weldbooksApi.get<ApiResponse<{ from: string; to: string; rate: number }>>(`/accounting-settings/exchange-rate/${from}/${to}`),
  /** Post documents from before automatic posting existed. `dryRun` only counts. */
  postingCatchUp: (dryRun: boolean) =>
    weldbooksApi.post<ApiResponse<PostingCatchUpResult>>('/accounting-settings/posting-catch-up', { dryRun }),

  // Entities + jurisdictions
  listJurisdictions: () => weldbooksApi.get<ApiResponse<JurisdictionSummary[]>>('/accounting-entities/jurisdictions'),
  listEntities: () => weldbooksApi.get<ApiResponse<AccountingEntity[]>>('/accounting-entities'),
  getEntity: (id: string) => weldbooksApi.get<ApiResponse<AccountingEntity>>(`/accounting-entities/${id}`),
  createEntity: (data: CreateAccountingEntityInput) =>
    weldbooksApi.post<ApiResponse<AccountingEntity>>('/accounting-entities', data),
  updateEntity: (id: string, data: UpdateAccountingEntityInput) =>
    weldbooksApi.patch<ApiResponse<UpdateAccountingEntityResult>>(`/accounting-entities/${id}`, data),
  /** US: point every account at the lines of the entity's current return. */
  applyTaxLines: (id: string, data: ApplyTaxLinesInput = {}) =>
    weldbooksApi.post<ApiResponse<ApplyTaxLinesResult>>(`/accounting-entities/${id}/apply-tax-lines`, data),
  /** US: the stored SSN in clear text (needs `tax_ids:reveal`; every reveal is logged). Never cache the result. */
  revealEntitySsn: (id: string, reason?: string) =>
    weldbooksApi.post<ApiResponse<{ ssn: string }>>(`/accounting-entities/${id}/reveal-ssn`, reason ? { reason } : {}),
  listNumberSequences: (id: string) =>
    weldbooksApi.get<ApiResponse<NumberSequence[]>>(`/accounting-entities/${id}/number-sequences`),
  updateNumberSequences: (id: string, sequences: NumberSequenceUpdate[]) =>
    weldbooksApi.patch<ApiResponse<NumberSequence[]>>(`/accounting-entities/${id}/number-sequences`, { sequences }),
  updateLockDates: (id: string, data: UpdateLockDatesInput) =>
    weldbooksApi.patch<ApiResponse<AccountingEntity>>(`/accounting-entities/${id}/lock-dates`, data),
  listLockExceptions: (id: string) =>
    weldbooksApi.get<ApiResponse<LockDateException[]>>(`/accounting-entities/${id}/lock-exceptions`),
  createLockException: (id: string, data: CreateLockExceptionInput) =>
    weldbooksApi.post<ApiResponse<LockDateException>>(`/accounting-entities/${id}/lock-exceptions`, data),
  revokeLockException: (id: string, exceptionId: string) =>
    weldbooksApi.post<ApiResponse<LockDateException>>(
      `/accounting-entities/${id}/lock-exceptions/${exceptionId}/revoke`,
    ),

  // Invoice templates (invoice designer): one default per entity, an invoice may pick one
  listInvoiceTemplates: (entityId: string) =>
    weldbooksApi.get<CursorListResponse<InvoiceTemplate>>(`/invoice-templates${buildQuery({ entityId })}`),
  getInvoiceTemplate: (id: string) => weldbooksApi.get<ApiResponse<InvoiceTemplate>>(`/invoice-templates/${id}`),
  createInvoiceTemplate: (data: CreateInvoiceTemplateInput) =>
    weldbooksApi.post<ApiResponse<InvoiceTemplate>>('/invoice-templates', data),
  /** `isDefault: true` makes it the entity's default and unsets the previous one. */
  updateInvoiceTemplate: (id: string, data: UpdateInvoiceTemplateInput) =>
    weldbooksApi.patch<ApiResponse<InvoiceTemplate>>(`/invoice-templates/${id}`, data),
  /** Invoices that used it fall back to the entity's default. */
  deleteInvoiceTemplate: (id: string) => weldbooksApi.delete<unknown>(`/invoice-templates/${id}`),
  /** A copy named "<name> (copy)", never the default. */
  duplicateInvoiceTemplate: (id: string) =>
    weldbooksApi.post<ApiResponse<InvoiceTemplate>>(`/invoice-templates/${id}/duplicate`),

  // Accounts
  /** `taxLine: 'none'` lists the income and expense accounts without a tax line (US); a line code lists the accounts on it. */
  listAccounts: (params?: { type?: string; subtype?: string; isActive?: string; search?: string; taxLine?: string }) =>
    weldbooksApi.get<ApiResponse<Account[]>>(`/gl-accounts${buildQuery(params || {})}`),
  /** US: the lines of the entity's income-tax return for a tax year (default: the current one). */
  getTaxLines: (year?: number) =>
    weldbooksApi.get<ApiResponse<TaxLineCatalog>>(`/gl-accounts/tax-lines${buildQuery({ year })}`),
  getAccount: (id: string) => weldbooksApi.get<ApiResponse<Account>>(`/gl-accounts/${id}`),
  /** The posted journal lines of an account, newest entry first. */
  listAccountTransactions: (id: string, params?: { page?: number; pageSize?: number }) =>
    weldbooksApi.get<PaginatedResponse<AccountTransaction>>(`/gl-accounts/${id}/transactions${buildQuery(params || {})}`),
  createAccount: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<Account>>('/gl-accounts', data),
  updateAccount: (id: string, data: Record<string, unknown>) => weldbooksApi.patch<ApiResponse<Account>>(`/gl-accounts/${id}`, data),
  deleteAccount: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/gl-accounts/${id}`),

  // Reporting dimensions (classes and locations)
  listDimensionValues: (filters: DimensionValueFilters = {}) =>
    weldbooksApi.get<CursorListResponse<DimensionValue>>(`/accounting-dimensions${buildQuery({ ...filters })}`),
  createDimensionValue: (data: CreateDimensionValueInput) =>
    weldbooksApi.post<ApiResponse<DimensionValue>>('/accounting-dimensions', data),
  updateDimensionValue: (id: string, data: UpdateDimensionValueInput) =>
    weldbooksApi.patch<ApiResponse<DimensionValue>>(`/accounting-dimensions/${id}`, data),
  /** 409 when the value is on bookings or has children: deactivate it instead. */
  deleteDimensionValue: (id: string) => weldbooksApi.delete<unknown>(`/accounting-dimensions/${id}`),

  // Tax Rates
  listTaxRates: (params?: { type?: string; isActive?: string }) =>
    weldbooksApi.get<ApiResponse<TaxRate[]>>(`/tax-rates${buildQuery(params || {})}`),
  getTaxRate: (id: string) => weldbooksApi.get<ApiResponse<TaxRate>>(`/tax-rates/${id}`),
  createTaxRate: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<TaxRate>>('/tax-rates', data),
  updateTaxRate: (id: string, data: Record<string, unknown>) => weldbooksApi.patch<ApiResponse<TaxRate>>(`/tax-rates/${id}`, data),
  deleteTaxRate: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/tax-rates/${id}`),

  // Contacts
  listCustomers: (params?: {
    role?: 'customer' | 'supplier' | 'both' | 'none';
    kind?: ContactKind;
    search?: string;
    page?: number;
    pageSize?: number;
    /** Archived contacts are left out unless asked for: `only` lists just them, `include` lists everyone. */
    archived?: 'only' | 'include';
  }) =>
    weldbooksApi.get<PaginatedResponse<Customer>>(`/accounting-contacts${buildQuery(params || {})}`),
  getCustomer: (id: string) => weldbooksApi.get<ApiResponse<Customer>>(`/accounting-contacts/${id}`),
  getCustomerBalance: (id: string) => weldbooksApi.get<ApiResponse<ContactBalance>>(`/accounting-contacts/${id}/balance`),
  createCustomer: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<Customer>>('/accounting-contacts', data),
  updateCustomer: (id: string, data: Record<string, unknown>) => weldbooksApi.patch<ApiResponse<Customer>>(`/accounting-contacts/${id}`, data),
  deleteCustomer: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/accounting-contacts/${id}`),
  archiveCustomer: (id: string) => weldbooksApi.post<ApiResponse<Customer>>(`/accounting-contacts/${id}/archive`),
  unarchiveCustomer: (id: string) => weldbooksApi.post<ApiResponse<Customer>>(`/accounting-contacts/${id}/unarchive`),
  importFromCrm: () => weldbooksApi.post<ApiResponse<{ imported: number }>>('/accounting-contacts/import-from-crm'),

  // Invoices
  listInvoices: (params?: { status?: string; type?: string; contactId?: string; from?: string; to?: string; overdue?: string; search?: string; page?: number; pageSize?: number }) =>
    weldbooksApi.get<PaginatedResponse<Invoice>>(`/invoices${buildQuery(params || {})}`),
  getInvoice: (id: string) => weldbooksApi.get<ApiResponse<InvoiceDetail>>(`/invoices/${id}`),
  getInvoicePdf: (id: string) => weldbooksApi.get<string>(`/invoices/${id}/pdf`),
  getInvoiceAttachment: (id: string, index: number) =>
    weldbooksApi.getBlob(`/invoices/${id}/attachments/${index}`),
  createInvoice: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<InvoiceDetail>>('/invoices', data),
  updateInvoice: (id: string, data: Record<string, unknown>) => weldbooksApi.patch<ApiResponse<Invoice>>(`/invoices/${id}`, data),
  deleteInvoice: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/invoices/${id}`),
  sendInvoice: (id: string) => weldbooksApi.patch<ApiResponse<Invoice>>(`/invoices/${id}/send`),
  /** `cancelled` works only for never-finalized invoices; `uncollectible` books a bad-debt write-off. */
  updateInvoiceStatus: (id: string, status: string) => weldbooksApi.patch<ApiResponse<Invoice>>(`/invoices/${id}/status`, { status }),
  finalizeInvoice: (id: string) => weldbooksApi.post<ApiResponse<{ invoiceId: string; journalEntryId: string }>>(`/invoices/${id}/finalize`),
  duplicateInvoice: (id: string) => weldbooksApi.post<ApiResponse<{ id: string }>>(`/invoices/${id}/duplicate`),
  createCreditNote: (id: string) => weldbooksApi.post<ApiResponse<{ id: string; invoiceNumber: string }>>(`/invoices/${id}/credit-note`),
  /** Apply a finalized credit note to an open invoice of the same customer (the one it credits by default). */
  applyCreditNote: (id: string, data: { invoiceId?: string; amount?: string } = {}) =>
    weldbooksApi.post<ApiResponse<{ creditNoteId: string; invoiceId: string; amount: string }>>(`/invoices/${id}/apply-credit`, data),
  recordInvoicePayment: (id: string, data: RecordInvoicePaymentInput) =>
    weldbooksApi.post<ApiResponse<unknown>>(`/invoices/${id}/record-payment`, data),
  createInvoiceFromOrder: (orderId: string) =>
    weldbooksApi.post<ApiResponse<{ invoiceId: string; invoiceNumber: string }>>(`/invoices/from-order/${orderId}`),

  // Bills
  listBills: (params?: { status?: string; contactId?: string; from?: string; to?: string; search?: string; page?: number; pageSize?: number }) =>
    weldbooksApi.get<PaginatedResponse<Bill>>(`/bills${buildQuery(params || {})}`),
  getBill: (id: string) => weldbooksApi.get<ApiResponse<BillDetail>>(`/bills/${id}`),
  getBillAttachment: (id: string, index: number) =>
    weldbooksApi.getBlob(`/bills/${id}/attachments/${index}`),
  createBill: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<Bill>>('/bills', data),
  updateBill: (id: string, data: Record<string, unknown>) => weldbooksApi.patch<ApiResponse<Bill>>(`/bills/${id}`, data),
  deleteBill: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/bills/${id}`),
  /** The account a bill line without an account of its own posts to: the supplier's default expense account, else the entity's. */
  getBillDefaultExpenseAccount: (contactId?: string) =>
    weldbooksApi.get<ApiResponse<{ defaultExpenseAccount: { id: string; code: string; name: string } | null }>>(
      `/bills/default-expense-account${buildQuery({ contactId })}`,
    ),
  getBillFromDocument: (docId: string) => weldbooksApi.post<ApiResponse<unknown>>(`/bills/from-document/${docId}`),
  approveBill: (id: string) => weldbooksApi.patch<ApiResponse<Bill>>(`/bills/${id}/approve`),
  rejectBill: (id: string, reason: string) => weldbooksApi.patch<ApiResponse<Bill>>(`/bills/${id}/reject`, { reason }),

  // Journal Entries
  listJournalEntries: (params?: { status?: string; sourceType?: string; from?: string; to?: string; search?: string; page?: number; pageSize?: number }) =>
    weldbooksApi.get<PaginatedResponse<JournalEntry>>(`/journal-entries${buildQuery(params || {})}`),
  getJournalEntry: (id: string) => weldbooksApi.get<ApiResponse<JournalEntryDetail>>(`/journal-entries/${id}`),
  createJournalEntry: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<JournalEntry>>('/journal-entries', data),
  postJournalEntry: (id: string) => weldbooksApi.post<ApiResponse<JournalEntry>>(`/journal-entries/${id}/post`),
  reverseJournalEntry: (id: string) => weldbooksApi.post<ApiResponse<{ id: string; entryNumber: string }>>(`/journal-entries/${id}/reverse`),
  /** Drafts only: a posted entry is reversed instead. */
  deleteJournalEntry: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/journal-entries/${id}`),

  // Bank Accounts
  listBankAccounts: () => weldbooksApi.get<ApiResponse<BankAccount[]>>('/bank-accounts'),
  getBankAccount: (id: string) => weldbooksApi.get<ApiResponse<BankAccount>>(`/bank-accounts/${id}`),
  createBankAccount: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<BankAccount>>('/bank-accounts', data),
  updateBankAccount: (id: string, data: Record<string, unknown>) => weldbooksApi.patch<ApiResponse<BankAccount>>(`/bank-accounts/${id}`, data),
  deleteBankAccount: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/bank-accounts/${id}`),

  // Bank Transactions
  listBankTransactions: (params?: { bankAccountId?: string; contactId?: string; status?: string; from?: string; to?: string; search?: string; page?: number; pageSize?: number }) =>
    weldbooksApi.get<PaginatedResponse<BankTransaction>>(`/bank-transactions${buildQuery(params || {})}`),
  getUnreconciledTransactions: () => weldbooksApi.get<ApiResponse<BankTransaction[]>>('/bank-transactions/unreconciled'),
  getTransactionSuggestions: (id: string) => weldbooksApi.get<ApiResponse<unknown[]>>(`/bank-transactions/${id}/suggestions`),
  reconcileTransaction: (id: string, data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<unknown>>(`/bank-transactions/${id}/reconcile`, data),
  excludeTransaction: (id: string) => weldbooksApi.post<ApiResponse<unknown>>(`/bank-transactions/${id}/exclude`),
  createBankTransaction: (data: {
    bankAccountId: string;
    date: string;
    amount: string | number;
    description?: string;
    valueDate?: string;
    counterpartyName?: string;
    counterpartyIban?: string;
    counterpartyBic?: string;
    reference?: string;
    notes?: string;
    categoryAccountId?: string;
  }) => weldbooksApi.post<ApiResponse<BankTransaction>>('/bank-transactions', data),
  importBankTransactions: (data: { bankAccountId: string; content: string; fileName: string; format?: string }) =>
    weldbooksApi.post<ApiResponse<{ batchId: string; format: string; totalParsed: number; imported: number; duplicates: number; autoReconciled: number; errors: Array<{ line?: number; message: string }> }>>('/bank-transactions/import', data),
  autoReconcile: (bankAccountId: string) =>
    weldbooksApi.post<ApiResponse<{ reconciledCount: number; results?: Array<{ transactionId: string; autoReconciled: boolean }> }>>('/bank-transactions/auto-reconcile', { bankAccountId }),

  // Reconciliation Rules
  listReconciliationRules: () =>
    weldbooksApi.get<ApiResponse<ReconciliationRule[]>>('/reconciliation-rules'),
  createReconciliationRule: (data: Partial<ReconciliationRule>) =>
    weldbooksApi.post<ApiResponse<ReconciliationRule>>('/reconciliation-rules', data),
  updateReconciliationRule: (id: string, data: Partial<ReconciliationRule>) =>
    weldbooksApi.patch<ApiResponse<ReconciliationRule>>(`/reconciliation-rules/${id}`, data),
  deleteReconciliationRule: (id: string) =>
    weldbooksApi.delete<ApiResponse<unknown>>(`/reconciliation-rules/${id}`),

  // VAT Returns
  listVatReturns: () => weldbooksApi.get<ApiResponse<VatReturn[]>>('/vat-returns'),
  getVatReturn: (id: string) => weldbooksApi.get<ApiResponse<VatReturn>>(`/vat-returns/${id}`),
  calculateVatReturn: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<{ id: string; rubrieken: Record<string, number>; recalculated?: boolean }>>('/vat-returns/calculate', data),
  updateVatReturn: (id: string, data: Record<string, unknown>) => weldbooksApi.patch<ApiResponse<VatReturn>>(`/vat-returns/${id}`, data),
  fileVatReturn: (id: string) => weldbooksApi.post<ApiResponse<TaxFiled>>(`/vat-returns/${id}/file`),
  /** Where there is no Digipoort: record that the return was filed with the tax authority by hand. */
  markVatReturnFiled: (id: string, data: { filingReference?: string; filedAt?: string }) =>
    weldbooksApi.post<ApiResponse<Pick<VatReturn, 'id' | 'status' | 'filingReference' | 'filedAt'>>>(
      `/vat-returns/${id}/mark-filed`,
      data,
    ),
  /** Only a return that was not filed yet can be deleted. */
  deleteVatReturn: (id: string) => weldbooksApi.delete<unknown>(`/vat-returns/${id}`),
  getVatReturnXml: (id: string) => weldbooksApi.get<string>(`/vat-returns/${id}/xml`),
  getVatFilingStatus: (id: string) =>
    weldbooksApi.get<ApiResponse<FilingStatus>>(`/vat-returns/${id}/filing-status`),
  createSuppletie: (id: string) =>
    weldbooksApi.post<ApiResponse<{ correctionRequired: boolean; id?: string; netDiff: number; foldIntoNextReturn?: boolean; suppletieDeadline?: string; message: string }>>(`/vat-returns/${id}/suppletie`),

  // ICP declarations (Opgaaf ICP)
  listIcpDeclarations: () => weldbooksApi.get<ApiResponse<IcpDeclaration[]>>('/icp-declarations'),
  getIcpDeclaration: (id: string) => weldbooksApi.get<ApiResponse<IcpDeclarationDetail>>(`/icp-declarations/${id}`),
  calculateIcpDeclaration: (data: Record<string, unknown>) =>
    weldbooksApi.post<ApiResponse<{ id: string; totalAmount: number; lineCount: number; skippedContacts: string[]; recalculated?: boolean }>>('/icp-declarations/calculate', data),
  /** Only a declaration that was not filed yet can be deleted. */
  deleteIcpDeclaration: (id: string) => weldbooksApi.delete<unknown>(`/icp-declarations/${id}`),
  fileIcpDeclaration: (id: string) => weldbooksApi.post<ApiResponse<TaxFiled>>(`/icp-declarations/${id}/file`),
  /** What Digipoort says about a declaration that was sent. */
  getIcpFilingStatus: (id: string) => weldbooksApi.get<ApiResponse<FilingStatus>>(`/icp-declarations/${id}/filing-status`),
  getIcpDeclarationXml: (id: string) => weldbooksApi.get<string>(`/icp-declarations/${id}/xml`),

  // Annual reports (KvK jaarrekening, Dutch entities)
  listAnnualReports: () => weldbooksApi.get<ApiResponse<AnnualReport[]>>('/annual-reports'),
  getAnnualReport: (id: string) => weldbooksApi.get<ApiResponse<AnnualReport>>(`/annual-reports/${id}`),
  createAnnualReport: (data: { fiscalYear: number; sizeClass: 'micro' | 'small' }) =>
    weldbooksApi.post<ApiResponse<AnnualReport>>('/annual-reports', data),
  updateAnnualReport: (id: string, data: AnnualReportPatch) =>
    weldbooksApi.patch<ApiResponse<AnnualReport>>(`/annual-reports/${id}`, data),
  /** The figures from the ledger again (a draft or rejected report only). */
  recalculateAnnualReport: (id: string) =>
    weldbooksApi.post<ApiResponse<AnnualReport>>(`/annual-reports/${id}/recalculate`),
  /** The XBRL file: its bytes and the name the server gave it. 400 while the report is incomplete. */
  downloadAnnualReportXbrl: (id: string) => weldbooksApi.getBlob(`/annual-reports/${id}/xbrl`),
  fileAnnualReport: (id: string) => weldbooksApi.post<ApiResponse<AnnualReportFiled>>(`/annual-reports/${id}/file`),
  markAnnualReportFiled: (id: string, data: { filingReference?: string; filedAt?: string }) =>
    weldbooksApi.post<ApiResponse<AnnualReport>>(`/annual-reports/${id}/mark-filed`, data),
  getAnnualReportFilingStatus: (id: string) =>
    weldbooksApi.get<ApiResponse<FilingStatus>>(`/annual-reports/${id}/filing-status`),
  deleteAnnualReport: (id: string) => weldbooksApi.delete<unknown>(`/annual-reports/${id}`),

  // Exports
  getXafAuditfile: (fiscalYear: number) => weldbooksApi.get<string>(`/accounting-exports/xaf?fiscalYear=${fiscalYear}`),

  // Documents
  listDocuments: (params?: { status?: string; type?: string; source?: string }) =>
    weldbooksApi.get<ApiResponse<Document[]>>(`/accounting-documents${buildQuery(params || {})}`),
  getDocument: (id: string) => weldbooksApi.get<ApiResponse<Document>>(`/accounting-documents/${id}`),
  createDocument: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<Document>>('/accounting-documents', data),
  processDocument: (id: string) => weldbooksApi.post<ApiResponse<unknown>>(`/accounting-documents/${id}/process`),
  rematchDocument: (id: string) => weldbooksApi.post<ApiResponse<{ id: string; matchedContactId: string | null }>>(`/accounting-documents/${id}/rematch`),
  linkDocument: (id: string, data: { linkedEntityType: string; linkedEntityId: string }) => weldbooksApi.patch<ApiResponse<unknown>>(`/accounting-documents/${id}/link`, data),
  rejectDocument: (id: string) => weldbooksApi.patch<ApiResponse<unknown>>(`/accounting-documents/${id}/reject`),
  deleteDocument: (id: string) => weldbooksApi.delete<unknown>(`/accounting-documents/${id}`),
  getDocumentStats: () => weldbooksApi.get<ApiResponse<Array<{ status: string; count: number }>>>('/accounting-documents/stats'),

  // Recurring Invoices
  listRecurringInvoices: () => weldbooksApi.get<ApiResponse<RecurringInvoice[]>>('/recurring-invoices'),
  getRecurringInvoice: (id: string) => weldbooksApi.get<ApiResponse<RecurringInvoice>>(`/recurring-invoices/${id}`),
  createRecurringInvoice: (data: Record<string, unknown>) => weldbooksApi.post<ApiResponse<RecurringInvoice>>('/recurring-invoices', data),
  updateRecurringInvoice: (id: string, data: Record<string, unknown>) => weldbooksApi.patch<ApiResponse<RecurringInvoice>>(`/recurring-invoices/${id}`, data),
  deleteRecurringInvoice: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/recurring-invoices/${id}`),
  pauseRecurringInvoice: (id: string) => weldbooksApi.patch<ApiResponse<unknown>>(`/recurring-invoices/${id}/pause`),
  resumeRecurringInvoice: (id: string) => weldbooksApi.patch<ApiResponse<unknown>>(`/recurring-invoices/${id}/resume`),
  generateRecurringInvoice: (id: string) => weldbooksApi.post<ApiResponse<{ invoiceId: string; invoiceNumber: string; nextIssueDate: string }>>(`/recurring-invoices/${id}/generate`),

  // Payments
  listPayments: (params?: { type?: string; contactId?: string; from?: string; to?: string; page?: number; pageSize?: number }) =>
    weldbooksApi.get<PaginatedResponse<Payment>>(`/payments${buildQuery(params || {})}`),
  getPayment: (id: string) => weldbooksApi.get<ApiResponse<Payment>>(`/payments/${id}`),
  createPayment: (data: CreatePaymentInput) => weldbooksApi.post<ApiResponse<{ id: string }>>('/payments', data),
  deletePayment: (id: string) => weldbooksApi.delete<ApiResponse<unknown>>(`/payments/${id}`),

  // Reports
  getProfitLoss: (query?: ReportQuery) => getReport<ProfitLossReport>('profit-loss', query),
  getBalanceSheet: (query?: ReportQuery) => getReport<BalanceSheetReport>('balance-sheet', query),
  getTrialBalance: (query?: ReportQuery) => getReport<TrialBalanceReport>('trial-balance', query),
  getGeneralLedger: (query: ReportQuery & { accountId: string }) =>
    getReport<GeneralLedgerReport>('general-ledger', query),
  getCashFlow: (query?: ReportQuery) => getReport<CashFlowReport>('cash-flow', query),
  getAgedReceivables: (query?: ReportQuery) => getReport<AgedReport>('aged-receivables', query),
  getAgedPayables: (query?: ReportQuery) => getReport<AgedReport>('aged-payables', query),
  /** US: the fiscal year's trial balance grouped by the lines of the entity's income-tax return. */
  getTaxWorksheet: (query?: ReportQuery) => getReport<TaxWorksheet>('tax-worksheet', query),
  /** The report as a download (`format=csv`, UTF-8 with BOM). */
  downloadReportCsv: (name: ReportName, query: ReportQuery = {}) =>
    weldbooksApi.getBlob(`/accounting-reports/${name}${reportQueryString(query, 'csv')}`),
  /** The report as a print-ready document (`format=print`) that `lib/weldbooks/report-pdf` turns into a PDF. */
  getReportPrintDocument: (name: ReportName, query: ReportQuery = {}) =>
    weldbooksApi.get<ApiResponse<ReportPrintDocument>>(`/accounting-reports/${name}${reportQueryString(query, 'print')}`),
  getVatSummary: (params?: { from?: string; to?: string }) => weldbooksApi.get<ApiResponse<unknown>>(`/accounting-reports/vat-summary${buildQuery(params || {})}`),
  getRevenueByCustomer: (params?: { from?: string; to?: string }) =>
    weldbooksApi.get<ApiResponse<unknown>>(`/accounting-reports/revenue-by-customer${buildQuery(params || {})}`),
  getExpenseByCategory: (params?: { from?: string; to?: string }) =>
    weldbooksApi.get<ApiResponse<unknown>>(`/accounting-reports/expense-by-category${buildQuery(params || {})}`),
};
