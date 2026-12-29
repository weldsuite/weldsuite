import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { useRouter } from '@/lib/router';
import { toast } from 'sonner';
import { useForm, useFieldArray, type UseFormRegisterReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  FileText,
  Plus,
  Trash2,
  StickyNote,
  ListOrdered,
  MapPin,
  Landmark,
} from 'lucide-react';
import {
  useCreateInvoice,
  useSendInvoice,
  useUpdateInvoice,
  useAccountingCustomer,
  useAccountingCustomers,
} from '@/hooks/queries/use-accounting-queries';
import { QuickAddContactDialog } from '@/app/weldbooks/customers/components/quick-add-contact-dialog';
import { useInvoiceTemplates } from '@/hooks/queries/use-invoice-template-queries';
import type { Customer, InvoiceDetail } from '@/lib/api/domains/weldbooks';
import type { InvoiceWithTax, TaxDocumentKind, TaxUse } from '@/lib/api/domains/weldbooks-sales-tax-preview';
import { type FormSection, type SummaryField } from '@/components/entity-overview';
import { toPostalAddressFormValue, type PostalAddress } from '@/components/address/postal-address';
import { useDocumentTexts } from '@/lib/weldbooks/use-document-texts';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { useJurisdictionLabels } from '@/lib/weldbooks/use-jurisdiction';
import { useEntityInvoiceDetails } from '@/lib/weldbooks/use-entity-invoice-details';
import { normalizeAccountingAddress } from '@/lib/weldbooks/address';
import { addDaysToIsoDate, toCalendarDate } from '@/lib/weldbooks/format';
import {
  EMPTY_SALES_TAX_LINE,
  overrideChecks,
  salesTaxLineFields,
  toTaxFormLine,
  type SalesTaxLineValues,
} from '@/lib/weldbooks/document-tax-form';
import { storedLineRate } from '@/lib/weldbooks/document-tax';
import { isEuCountry } from '@/lib/weldbooks/contact-id-labels';
import { ContactPicker } from '@/components/accounting/contact-picker';
import { DocumentCurrencyFields } from '@/components/accounting/document-currency-fields';
import { isValidHsnSac } from '@/lib/weldbooks/gst';
import {
  EMPTY_BR_DOCUMENT,
  EMPTY_BR_LINE,
  brDocumentChecks,
  brDocumentFields,
  brDocumentPayload,
  brDocumentProblems,
  brDocumentValuesFromStored,
  brLineChecks,
  brLineFields,
  brLineProblems,
  brLineValuesFromStored,
  type BrDocumentMessages,
  type BrLineMessages,
  type BrLineValues,
} from '@/lib/weldbooks/br-fiscal';
import { productTaxCode } from '@/lib/weldbooks/tax-codes';
import type { ProductOption } from '@/hooks/queries/use-weldbooks-tax-preview';
import { useLeaveGuard } from '@/app/weldbooks/components/use-leave-guard';
import { InvoiceAddressSection } from './invoice-address-section';
import { InvoiceEditorLayout } from './invoice-editor-layout';
import { KorNotice } from './kor-notice';
import { OssNotice } from './oss-notice';
import { useLineTaxRates } from './use-line-tax-rates';
import { LineTaxRateSelect } from './line-tax-rate-select';
import { InvoicePreview } from './invoice-preview';
import { AddressNeededNotice, DocumentTaxPanel } from './document-tax-panel';
import { InvoiceLineExtras } from './invoice-line-extras';
import { BrDocumentSection, BrLineFields, BrTaxSummary } from './br-fields';
import { EntityInvoiceDetailsNotice } from './entity-invoice-details';
import { GstTaxSplit, PlaceOfSupplySelect } from './gst-fields';
import { DiscardCreditMemoDraft } from './discard-credit-memo-draft';
import { buildInvoicePayload } from './invoice-payload';
import { ProductPicker } from './product-picker';
import { useDescribeError } from './sales-tax-error-notice';
import { ShipFromSection } from './ship-from-section';
import { useDocumentTaxPreview } from './use-document-tax-preview';

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

const DEFAULT_PAYMENT_TERMS_DAYS = 30;

const addressSchema = z.object({
  line1: z.string().optional(),
  line2: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().optional(),
  county: z.string().optional(),
});

function createInvoiceFormSchema(
  st: (key: string) => string,
  lineMessages: { quantityRequired: string; unitPriceRequired: string; dueBeforeIssue: string },
  overrideMessages: { reasonRequired: string; amountInvalid: string; hsnInvalid: string },
  brMessages: { line: BrLineMessages; document: BrDocumentMessages },
  /** A credit note has no due date to check. */
  isCreditMemo: boolean,
) {
  const lineItemSchema = z
    .object({
      /** The stored line, when a draft is edited. */
      id: z.string().default(''),
      description: z.string().min(1, st('sweep.weldbooks.invoiceDialog.descriptionRequired')),
      // Negative quantities are allowed (corrections, discount lines): they carry negative tax.
      quantity: z.coerce.number<number>(lineMessages.quantityRequired).default(1),
      unitPrice: z.coerce
        .number<number>(lineMessages.unitPriceRequired)
        .min(0, st('sweep.weldbooks.invoiceDialog.mustBeAtLeastZero'))
        .default(0),
      taxRateId: z.string().nullable().optional(),
      accountId: z.string().nullable().optional(),
      unit: z.string().optional().default(''),
      /** India GST: HSN or SAC code (4 to 8 digits). */
      hsnSac: z.string().optional().default(''),
      discountPercent: z.coerce
        .number<number>()
        .min(0, st('sweep.weldbooks.invoiceDialog.discountPercentRange'))
        .max(100, st('sweep.weldbooks.invoiceDialog.discountPercentRange'))
        .default(0),
      ...salesTaxLineFields,
      ...brLineFields,
    })
    .superRefine(overrideChecks(overrideMessages))
    .superRefine(brLineChecks(brMessages.line))
    .superRefine((line, ctx) => {
      if (!isValidHsnSac(line.hsnSac)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['hsnSac'], message: overrideMessages.hsnInvalid });
      }
    });

  return z
    .object({
    ...brDocumentFields,
    contactId: z.string().min(1, st('sweep.weldbooks.invoiceDialog.customerRequired')),
    issueDate: z.string().min(1, st('sweep.weldbooks.invoiceDialog.issueDateRequired')),
    dueDate: z.string().min(1, st('sweep.weldbooks.invoiceDialog.dueDateRequired')),
    reference: z.string().optional().default(''),
    /** The invoice template it prints with; null uses the company's default. */
    templateId: z.string().nullable().default(null),
    notes: z.string().optional().default(''),
    internalNotes: z.string().optional().default(''),
    /** India GST: two-digit state code of the place of supply; '' derives it from the customer. */
    placeOfSupply: z.string().default(''),
    currency: z.string().default(''),
    exchangeRate: z.string().default(''),
    billingAddress: addressSchema,
    shipToDifferent: z.boolean(),
    shippingAddress: addressSchema,
    shipFromDifferent: z.boolean().default(false),
    shipFromAddress: addressSchema,
    marketplaceFacilitated: z.boolean().default(false),
    items: z.array(lineItemSchema).min(1, st('sweep.weldbooks.invoiceDialog.atLeastOneLineItem')),
    })
    .superRefine(brDocumentChecks(brMessages.document))
    .superRefine((values, ctx) => {
      if (!isCreditMemo && values.issueDate && values.dueDate && values.dueDate < values.issueDate) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['dueDate'], message: lineMessages.dueBeforeIssue });
      }
    });
}

type InvoiceFormValues = z.infer<ReturnType<typeof createInvoiceFormSchema>>;

/** The template select's value for "use the company's default". */
const DEFAULT_TEMPLATE = '__default__';

const emptyLine = {
  id: '',
  description: '',
  quantity: 1,
  unitPrice: 0,
  taxRateId: null,
  accountId: null,
  unit: '',
  hsnSac: '',
  discountPercent: 0,
  ...EMPTY_SALES_TAX_LINE,
  ...EMPTY_BR_LINE,
};

/** A credit note opens in its side panel on the credit notes list. */
const creditNoteHref = (id: string) => `/weldbooks/credit-notes?stack=invoice:${id}`;

/** The kind of document an invoice row is, for the tax calculation. */
function documentKind(invoice: Pick<InvoiceDetail, 'type'> | undefined): TaxDocumentKind {
  if (invoice?.type === 'credit_note') return 'credit_memo';
  if (invoice?.type === 'proforma') return 'estimate';
  return 'invoice';
}

/** The heading and the submit label of the form: a credit memo has its own, an invoice says new / edit. */
function invoiceFormTitles(
  mode: 'add' | 'edit',
  isCreditMemo: boolean,
  texts: {
    tf: { newInvoice: string; editInvoice: string; createInvoice: string; updateInvoice: string };
    creditMemoTitle: string;
    creditMemoSave: string;
    creditNoteName: string;
  },
): { title: string; submitText: string } {
  const { tf } = texts;
  const invoiceTitle = mode === 'add' ? tf.newInvoice : tf.editInvoice;
  // "Edit credit memo" / "Creditfactuur bewerken": the jurisdiction's name for it, in the sentence.
  const creditMemoTitle = texts.creditMemoTitle.replace('{name}', texts.creditNoteName.toLowerCase());
  const title = isCreditMemo ? creditMemoTitle.charAt(0).toUpperCase() + creditMemoTitle.slice(1) : invoiceTitle;
  // A credit note saves as "Update credit note", not "Update Invoice".
  const creditNoteSave = texts.creditMemoSave.replace('{name}', texts.creditNoteName.toLowerCase());
  const invoiceSave = mode === 'add' ? tf.createInvoice : tf.updateInvoice;
  const submitText = isCreditMemo ? creditNoteSave.charAt(0).toUpperCase() + creditNoteSave.slice(1) : invoiceSave;
  return { title, submitText };
}

interface InvoiceTemplateSelectProps {
  entityId: string | undefined;
  /** The chosen template; null uses the company's default. */
  value: string | null | undefined;
  onChange: (templateId: string | null) => void;
}

/** Picks the template an invoice prints with. Renders nothing while the company has none. */
function InvoiceTemplateSelect({ entityId, value, onChange }: Readonly<InvoiceTemplateSelectProps>) {
  const { t } = useI18n();
  const tt = t.accounting.invoiceTemplates;
  const { data: templates } = useInvoiceTemplates(entityId);
  if (!templates || templates.length === 0) return null;

  const defaultTemplate = templates.find((template) => template.isDefault);
  return (
    <div className="space-y-2">
      <Label htmlFor="templateId">{tt.form.label}</Label>
      <Select value={value ?? DEFAULT_TEMPLATE} onValueChange={(val) => onChange(val === DEFAULT_TEMPLATE ? null : val)}>
        <SelectTrigger id="templateId" className="shadow-none" aria-describedby="templateId-help">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_TEMPLATE}>
            {defaultTemplate ? tt.form.defaultNamed.replace('{name}', defaultTemplate.name) : tt.form.default}
          </SelectItem>
          {templates.map((template) => (
            <SelectItem key={template.id} value={template.id}>
              {template.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p id="templateId-help" className="text-xs text-muted-foreground">
        {tt.form.hint}
      </p>
    </div>
  );
}

type PreviewCustomer = { name: string; email: string } | null;

/** The customer the preview prints: the picked one's name and email; null until one is picked. */
function previewCustomerOf(
  contactId: string,
  data: { name?: string | null; email?: string | null } | undefined,
  label: string,
  listEmail: string | null | undefined,
): PreviewCustomer {
  if (!contactId) return null;
  return { name: data?.name || label, email: data?.email || listEmail || '' };
}

/**
 * "Create and mark as sent": held back while the company details an invoice needs are missing.
 * Nothing is e-mailed (the invoice is only finalized and marked sent), so a customer without an
 * email address is no reason to hold it back.
 */
function createAndSendAction(texts: {
  label: string;
  pendingText: string;
  /** Why the company details hold it back; undefined when they are complete. */
  detailsMissing: string | undefined;
  pending: boolean;
  onClick: () => void;
}) {
  return {
    label: texts.label,
    pendingText: texts.pendingText,
    pending: texts.pending,
    disabled: texts.detailsMissing !== undefined,
    title: texts.detailsMissing,
    onClick: texts.onClick,
  };
}

/**
 * The company details every invoice must show (VAT number, KvK, IBAN, address): a new invoice
 * can be saved as a draft without them, but "Create and send" (which finalizes) waits for them,
 * as books-api does. A draft being edited only says which are missing.
 */
function useInvoiceDetailsGate(mode: 'add' | 'edit') {
  const { t } = useI18n();
  const details = useEntityInvoiceDetails();
  const blocked = mode === 'add' && details.missing.length > 0;
  return {
    details,
    noticeContext: mode === 'add' ? ('create' as const) : ('issue' as const),
    /** Why "Create and send" waits, for its title; undefined when it doesn't. */
    sendBlockedReason: blocked ? t.accounting.entityInvoiceDetails.createBlocked : undefined,
  };
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface InvoiceFormProps {
  mode: 'add' | 'edit';
  invoice?: InvoiceDetail;
  /** A new invoice starts with this customer picked (the contact panel's "New invoice"). */
  initialContactId?: string;
}

/** A line with a product picked: the product names it and prices it when the line has no price yet. */
function productLinePatch(current: { description?: string; unitPrice?: number }, product: ProductOption) {
  return {
    productId: product.id,
    // The product's tax class gives the line its tax code; the user can still change it.
    taxCode: productTaxCode(product) ?? '',
    description: current.description || product.name,
    unitPrice: Number(current.unitPrice) > 0 || !product.price ? current.unitPrice : product.price,
  };
}

/** The HSN / SAC code of a line (India GST), with its format help or the problem with what was typed. */
function LineHsnSacField({
  id,
  label,
  placeholder,
  help,
  error,
  registration,
}: Readonly<{
  id: string;
  label: string;
  placeholder: string;
  help: string;
  error: string | undefined;
  registration: UseFormRegisterReturn;
}>) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        inputMode="numeric"
        maxLength={8}
        placeholder={placeholder}
        className="shadow-none"
        aria-describedby={`${id}-help`}
        {...registration}
      />
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : (
        <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>
      )}
    </div>
  );
}

/** Sends a freshly created draft (that finalizes it on the server first); a refusal leaves the draft saved. */
async function sendCreatedInvoice(
  send: (id: string) => Promise<unknown>,
  id: string,
  texts: { sent: string; notSent: string },
  describeError: (error: unknown) => string | undefined,
) {
  try {
    await send(id);
    toast.success(texts.sent);
  } catch (sendError) {
    toast.error(texts.notSent, { description: describeError(sendError) });
  }
}

/** The currency an invoice is saved in: its own when it is being edited, else the entity's. */
function invoiceSaveCurrency(mode: 'add' | 'edit', invoice: InvoiceDetail | undefined, entityCurrency: string | null | undefined) {
  return mode === 'edit' && invoice?.currency ? invoice.currency : entityCurrency;
}

/** The confirmation after an update: a credit memo or an invoice. */
function updatedInvoiceText(isCreditMemo: boolean, creditMemoText: string, invoiceText: string): string {
  return isCreditMemo ? creditMemoText : invoiceText;
}

/** Where an updated invoice opens: a credit note on its own page, an invoice on the list. */
function updatedInvoiceHref(isCreditMemo: boolean, invoiceId: string): string {
  return isCreditMemo ? creditNoteHref(invoiceId) : '/weldbooks/invoices';
}

/** A new invoice (not a credit memo) is saved as a draft, or saved and sent in one go. */
function canCreateAndSendInvoice(mode: 'add' | 'edit', isCreditMemo: boolean): boolean {
  return mode === 'add' && !isCreditMemo;
}

/** The value when the condition holds, else undefined; the value is only built then. */
function onlyWhen<T>(condition: boolean, build: () => T): T | undefined {
  return condition ? build() : undefined;
}

/** The first text when the condition holds, else the second. */
function textWhen(condition: boolean, whenTrue: string, otherwise: string): string {
  return condition ? whenTrue : otherwise;
}

/** The problem with a field, under it; nothing when there is none. */
function FormFieldError({ id, message }: Readonly<{ id?: string; message: string | undefined }>) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm text-destructive">
      {message}
    </p>
  );
}

/** A date input with its label and problem. */
function FormDateField({
  id,
  label,
  registration,
  error,
}: Readonly<{ id: string; label: string; registration: UseFormRegisterReturn; error: string | undefined }>) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="date"
        className="shadow-none"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        {...registration}
      />
      <FormFieldError id={`${id}-error`} message={error} />
    </div>
  );
}

/** The warning above the address section while the sales tax cannot be worked out for lack of an address. */
function addressNeededNotice(salesTax: boolean, addressIncomplete: boolean | undefined) {
  return salesTax && addressIncomplete ? <AddressNeededNotice /> : null;
}

/** The customer picker, or the offer to add the first customer when there are none. */
function CustomerSelectField({
  noCustomers,
  value,
  onChange,
  onAddCustomer,
  error,
}: Readonly<{
  noCustomers: boolean;
  value: string;
  onChange: (contactId: string) => void;
  onAddCustomer: () => void;
  error: string | undefined;
}>) {
  const { t } = useI18n();
  const tf = t.accounting.invoiceForm;
  return (
    <div className="space-y-2">
      <Label htmlFor="contactId">{tf.customer}</Label>
      {noCustomers ? (
        <div className="flex items-center justify-between gap-3 min-h-9 rounded-md border border-dashed border-border pr-1 pl-3">
          <span className="text-sm text-muted-foreground">{t.accounting.contacts.noCustomersYet}</span>
          <Button type="button" variant="outline" size="sm" className="h-7 shadow-none" onClick={onAddCustomer}>
            {t.accounting.contacts.addCustomerTitle}
          </Button>
        </div>
      ) : (
        <ContactPicker
          id="contactId"
          role="customer"
          value={value}
          onChange={onChange}
          placeholder={tf.selectCustomer}
          searchPlaceholder={t.accounting.customersPage.searchPlaceholder}
          invalid={Boolean(error)}
        />
      )}
      <FormFieldError message={error} />
    </div>
  );
}

type StoredInvoiceItem = NonNullable<InvoiceWithTax['items']>[number];

/** A stored invoice line as form values. */
function storedLineValues(item: StoredInvoiceItem) {
  return {
    id: item.id,
    description: item.description ?? '',
    quantity: Number.parseFloat(item.quantity ?? '1') || 1,
    unitPrice: Number.parseFloat(item.unitPrice) || 0,
    taxRateId: storedLineRate(item),
    accountId: item.accountId ?? null,
    unit: item.unit ?? '',
    hsnSac: item.hsnSac ?? '',
    discountPercent: Number.parseFloat(item.discountPercent ?? '0') || 0,
    productId: item.productId ?? '',
    taxCode: item.taxCode ?? '',
    taxUse: (item.taxUse ?? '') as '' | TaxUse,
    taxIncluded: Boolean(item.taxIncluded),
    taxOverrideEnabled: item.taxOverrideAmount !== null && item.taxOverrideAmount !== undefined,
    taxOverrideAmount: item.taxOverrideAmount ?? '',
    taxOverrideReason: item.taxOverrideReason ?? '',
    classId: item.classId ?? '',
    locationId: item.locationId ?? '',
    originalLineId: item.originalLineId ?? '',
    ...brLineValuesFromStored(item),
  };
}

/** The form's starting values: the stored invoice when editing, else an empty one dated today. */
function buildInvoiceDefaultValues(
  mode: 'add' | 'edit',
  stored: InvoiceWithTax | undefined,
  templateId: string | null | undefined,
  issueDate: string,
  initialContactId = '',
) {
  if (mode === 'edit' && stored) {
    const billing = normalizeAccountingAddress(stored.billingAddress);
    const shipping = normalizeAccountingAddress(stored.shippingAddress);
    const shipFrom = normalizeAccountingAddress(stored.shipFromAddress);
    return {
      contactId: stored.contactId ?? '',
      issueDate: toCalendarDate(stored.issueDate) ?? issueDate,
      dueDate: toCalendarDate(stored.dueDate) ?? addDaysToIsoDate(issueDate, DEFAULT_PAYMENT_TERMS_DAYS),
      reference: stored.reference ?? '',
      templateId: templateId ?? null,
      notes: stored.notes ?? '',
      internalNotes: stored.internalNotes ?? '',
      placeOfSupply: stored.placeOfSupply ?? '',
      ...brDocumentValuesFromStored(stored.fiscalData),
      currency: stored.currency ?? '',
      exchangeRate: '',
      billingAddress: toPostalAddressFormValue(billing),
      shipToDifferent: !!shipping,
      shippingAddress: toPostalAddressFormValue(shipping),
      shipFromDifferent: !!shipFrom,
      shipFromAddress: toPostalAddressFormValue(shipFrom),
      marketplaceFacilitated: Boolean(stored.marketplaceFacilitated),
      items:
        stored.items && stored.items.length > 0
          ? stored.items.map(storedLineValues)
          : [{ ...emptyLine }],
    };
  }
  return {
    contactId: initialContactId,
    issueDate,
    dueDate: addDaysToIsoDate(issueDate, DEFAULT_PAYMENT_TERMS_DAYS),
    reference: '',
    templateId: null,
    notes: '',
    internalNotes: '',
    placeOfSupply: '',
    ...EMPTY_BR_DOCUMENT,
    // The customer's currency, else the entity's: set once the customer or the entity is known.
    currency: '',
    exchangeRate: '',
    billingAddress: toPostalAddressFormValue(null),
    shipToDifferent: false,
    shippingAddress: toPostalAddressFormValue(null),
    shipFromDifferent: false,
    shipFromAddress: toPostalAddressFormValue(null),
    marketplaceFacilitated: false,
    items: [{ ...emptyLine }],
  };
}

/** Where an invoice is delivered to, and whether the customer is a consumer in another EU country. */
function invoiceBuyer(
  values: { contactId: string; shipToDifferent: boolean; shippingAddress: { country?: string }; billingAddress: { country?: string } },
  customer: Pick<Customer, 'vatNumber' | 'shippingAddress' | 'billingAddress'> | undefined,
  sellerCountry: string | null | undefined,
): { buyerCountry: string | undefined; consumerAbroad: boolean } {
  if (values.contactId && !customer) return { buyerCountry: undefined, consumerAbroad: false };
  const country =
    (values.shipToDifferent && values.shippingAddress.country) ||
    values.billingAddress.country ||
    normalizeAccountingAddress(customer?.shippingAddress)?.country ||
    normalizeAccountingAddress(customer?.billingAddress)?.country ||
    '';
  const buyerCountry = country.toUpperCase();
  const seller = sellerCountry?.toUpperCase();
  const abroad = isEuCountry(seller) && isEuCountry(buyerCountry) && buyerCountry !== seller;
  return { buyerCountry, consumerAbroad: abroad && Boolean(customer) && !customer?.vatNumber?.trim() };
}

export function InvoiceForm({ mode, invoice, initialContactId }: Readonly<InvoiceFormProps>) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  /** "Create and send" is running (as opposed to a plain save). */
  const [sending, setSending] = useState(false);
  const { t } = useI18n();
  const st = useTranslations();
  const tf = t.accounting.invoiceForm;
  const td = useDocumentTexts();
  const kind = documentKind(invoice);
  const isCreditMemo = kind === 'credit_memo';
  const tbd = t.weldbooksBr.document;
  const brMessages = useMemo(
    () => ({
      line: { ncm: tbd.errors.ncm, cfop: tbd.errors.cfop, cest: tbd.errors.cest, percent: tbd.errors.percent, issRate: tbd.errors.issRate },
      document: { iss: tbd.errors.iss, irrf: tbd.errors.irrf, inss: tbd.errors.inss, accessKey: tbd.errors.accessKey },
    }),
    [tbd.errors],
  );
  const invoiceFormSchema = useMemo(
    () =>
      createInvoiceFormSchema(st, {
        quantityRequired: tf.quantityRequired,
        unitPriceRequired: tf.unitPriceRequired,
        dueBeforeIssue: tf.dueBeforeIssue,
      }, {
        reasonRequired: td.line.overrideReasonRequired,
        amountInvalid: td.line.overrideAmountInvalid,
        hsnInvalid: t.weldbooksIn.gst.hsnSacInvalid,
      }, brMessages, isCreditMemo),
    [st, tf.quantityRequired, tf.unitPriceRequired, tf.dueBeforeIssue, isCreditMemo, td.line.overrideReasonRequired, td.line.overrideAmountInvalid, t.weldbooksIn.gst.hsnSacInvalid, brMessages],
  );
  const { currency, entityCurrency, formatMoney, today, entity } = useWeldbooksFormat();
  const { labels, features } = useJurisdictionLabels();
  const gst = features.gstReturn;
  // Brazil: NCM / CFOP and fiscal details per line, withholdings per invoice, taxes grouped by treatment.
  const br = features.brTaxReturn;
  const describeError = useDescribeError();
  const detailsGate = useInvoiceDetailsGate(mode);
  const sendBlocked = detailsGate.sendBlockedReason;

  const createMutation = useCreateInvoice();
  const updateMutation = useUpdateInvoice();
  const sendMutation = useSendInvoice();

  // Invoices only go to customers — exclude suppliers. Backend expands
  // role=customer to include "both"-role contacts, so dual-role parties qualify.
  // The picker searches the server as you type; this one row only tells whether there is any customer at all.
  const { data: contactsData, isLoading: contactsLoading } = useAccountingCustomers({ role: 'customer', pageSize: 1 });

  // Customers have loaded and there are none: the picker offers to add the first one instead.
  const noCustomers = !contactsLoading && !!contactsData && (contactsData.data ?? []).length === 0;
  const [addCustomerOpen, setAddCustomerOpen] = useState(false);

  const stored = invoice as unknown as InvoiceWithTax | undefined;

  // Build default values
  const defaultValues = useMemo(
    () => buildInvoiceDefaultValues(mode, stored, invoice?.templateId, today(), initialContactId),
    [mode, stored, invoice?.templateId, today, initialContactId],
  );

  const form = useForm({
    resolver: zodResolver(invoiceFormSchema),
    defaultValues,
  });

  const { allowLeave, leaveDialog } = useLeaveGuard(() => form.getValues());

  const { fields, append, remove, update } = useFieldArray({
    control: form.control,
    name: 'items',
  });

  const issueDate = form.watch('issueDate');
  const { data: selectedContactData } = useAccountingCustomer(form.watch('contactId'));
  const { buyerCountry, consumerAbroad } = invoiceBuyer(form.watch(), selectedContactData?.data, entity?.jurisdictionCode);
  const lineRateIds = useCallback(() => form.getValues('items').map((item) => item.taxRateId), [form]);
  const setLineRate = useCallback(
    (index: number, taxRateId: string | null) => update(index, { ...form.getValues(`items.${index}`), taxRateId }),
    [form, update],
  );
  const { taxRates, otherCountryRates, defaultRateId, kor, oss, noVatAbroad } = useLineTaxRates({
    isNew: mode === 'add',
    invoiceId: invoice?.id,
    issueDate,
    smallBusinessScheme: features.smallBusinessScheme,
    isCreditMemo,
    buyerCountry,
    consumerAbroad,
    entity,
    salesTax: features.salesTax,
    usedRates: stored?.items,
    lineRateIds,
    setLineRate,
  });

  /** The user typed in (or emptied) the exchange rate: an emptied one resets it to the rate of the issue date. */
  const rateEdited = useRef(false);

  const watched = form.watch();
  const watchedItems = watched.items;
  const watchedContactId = watched.contactId;
  const displayCurrency = watched.currency || invoice?.currency || entityCurrency || currency;

  // The due date follows the issue date and the customer's payment terms until
  // the user picks one by hand (new invoices). The customer's default use feeds the lines.
  const dueDatePicked = useRef(false);
  const selectedTerms = selectedContactData?.data?.paymentTermsDays;
  const customerUse = (selectedContactData?.data as { taxUse?: TaxUse | null } | undefined)?.taxUse ?? null;
  useEffect(() => {
    if (mode !== 'add' || dueDatePicked.current || !issueDate) return;
    form.setValue('dueDate', addDaysToIsoDate(issueDate, selectedTerms ?? DEFAULT_PAYMENT_TERMS_DAYS));
  }, [mode, selectedTerms, issueDate, form]);

  // A new invoice is in the customer's currency, else the entity's, until the user picks one.
  const customerCurrency = (selectedContactData?.data as { currency?: string | null } | undefined)?.currency ?? null;
  useEffect(() => {
    if (mode !== 'add' || form.getFieldState('currency').isDirty) return;
    const next = customerCurrency?.toUpperCase() || entityCurrency;
    if (next && form.getValues('currency') !== next) form.setValue('currency', next);
  }, [mode, customerCurrency, entityCurrency, form]);
  // An edited invoice without a stored currency still gets the entity's.
  useEffect(() => {
    if (!form.getValues('currency') && entityCurrency) form.setValue('currency', entityCurrency);
  }, [entityCurrency, form]);

  const setBillingAddress = useCallback(
    (next: PostalAddress) => form.setValue('billingAddress', toPostalAddressFormValue(next), { shouldDirty: true }),
    [form],
  );
  const setShippingAddress = useCallback(
    (next: PostalAddress) => form.setValue('shippingAddress', toPostalAddressFormValue(next), { shouldDirty: true }),
    [form],
  );
  const setShipToDifferent = useCallback(
    (next: boolean) => form.setValue('shipToDifferent', next, { shouldDirty: true }),
    [form],
  );

  // ---------------------------------------------------------------------------
  // Tax: what the server calculates for the form's state (nothing is computed here)
  // ---------------------------------------------------------------------------

  const { salesTax, preview, totals, lineTax } = useDocumentTaxPreview({
    kind,
    contactId: watchedContactId,
    issueDate: watched.issueDate,
    currency: watched.currency || invoice?.currency || entityCurrency,
    billingAddress: watched.billingAddress,
    shipToDifferent: watched.shipToDifferent,
    shippingAddress: watched.shippingAddress,
    shipFromDifferent: watched.shipFromDifferent,
    shipFromAddress: watched.shipFromAddress,
    marketplaceFacilitated: watched.marketplaceFacilitated,
    originalInvoiceId: stored?.creditNoteForInvoiceId,
    placeOfSupply: gst ? watched.placeOfSupply : undefined,
    fiscalData: br ? brDocumentPayload(watched) : undefined,
    lines: (watchedItems ?? []).map(toTaxFormLine),
  });

  const setLine = (index: number, patch: Partial<SalesTaxLineValues> | Partial<BrLineValues>) => {
    const current = form.getValues(`items.${index}`);
    form.setValue(`items.${index}`, { ...current, ...patch }, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
  };

  const selectProduct = (index: number, product: ProductOption | null) => {
    if (!product) {
      setLine(index, { productId: '' });
      return;
    }
    const current = form.getValues(`items.${index}`);
    form.setValue(`items.${index}`, { ...current, ...productLinePatch(current, product) }, { shouldDirty: true });
  };

  // ---------------------------------------------------------------------------
  // Submit
  // ---------------------------------------------------------------------------

  /** Saves a new invoice, sends it when asked, and opens it on the list the way a row click shows it. */
  const createInvoice = async (payload: Record<string, unknown>, intent: 'save' | 'send') => {
    const created = await createMutation.mutateAsync(payload);
    const createdId = created?.data?.id;
    if (intent === 'send' && createdId) {
      await sendCreatedInvoice(
        sendMutation.mutateAsync,
        createdId,
        { sent: t.accounting.sendInvoice.sent, notSent: tf.createdNotSent },
        describeError,
      );
    } else {
      toast.success(tf.invoiceCreated);
    }
    allowLeave();
    router.push(createdId ? `/weldbooks/invoices?stack=invoice:${createdId}` : '/weldbooks/invoices');
  };

  const onSubmit = (values: InvoiceFormValues, intent: 'save' | 'send' = 'save') => {
    if (intent === 'send' && sendBlocked) return;
    setSending(intent === 'send');
    startTransition(async () => {
      try {
        const payload = buildInvoicePayload(values, {
          mode,
          kind,
          salesTax,
          gst,
          br,
          currency: invoiceSaveCurrency(mode, invoice, entityCurrency),
          // An emptied rate field on an invoice that held one: back to the rate of the issue date.
          resetExchangeRate: mode === 'edit' && rateEdited.current,
        });
        // Only a changed choice is sent; null means the company's default template (and clears an earlier choice).
        if (values.templateId !== (invoice?.templateId ?? null)) payload.templateId = values.templateId;

        if (mode !== 'edit' || !invoice) {
          await createInvoice(payload, intent);
          return;
        }
        await updateMutation.mutateAsync({ id: invoice.id, data: payload });
        allowLeave();
        toast.success(updatedInvoiceText(isCreditMemo, td.form.creditMemoUpdated.replace('{name}', labels.creditNote), tf.invoiceUpdated));

        setTimeout(() => {
          router.push(updatedInvoiceHref(isCreditMemo, invoice.id));
        }, 500);
      } catch (error) {
        toast.error(tf.failedToSave, { description: describeError(error) });
      }
    });
  };

  // ---------------------------------------------------------------------------
  // Selected contact label
  // ---------------------------------------------------------------------------

  // The picked customer is read by its own id: the picker's list is only a page of them.
  const selectedContact = selectedContactData?.data;
  const contactLabel = selectedContact?.name ?? selectedContact?.email ?? '';

  const entityAddress = normalizeAccountingAddress(entity?.address);
  const lineErrors = form.formState.errors.items;

  // ---------------------------------------------------------------------------
  // Sections
  // ---------------------------------------------------------------------------

  const sections: FormSection[] = [
    {
      title: tf.basicInformation,
      icon: FileText,
      content: (
        <>
          <EntityInvoiceDetailsNotice
            entity={detailsGate.details.entity}
            missing={detailsGate.details.missing}
            labels={detailsGate.details.labels}
            context={detailsGate.noticeContext}
          />
          {isCreditMemo && <InfoBanner variant="info">{td.form.creditMemoNote.replace('{name}', labels.creditNote.toLowerCase())}</InfoBanner>}
          <KorNotice
            kor={kor}
            issueDate={issueDate}
            subtotal={displayCurrency === entityCurrency ? Number(totals.subtotal) || 0 : null}
          />
          <OssNotice
            oss={oss}
            exempt={noVatAbroad}
            country={buyerCountry ?? ''}
            subtotal={displayCurrency === entityCurrency ? Number(totals.subtotal) || 0 : null}
          />
          <CustomerSelectField
            noCustomers={noCustomers}
            value={form.watch('contactId')}
            onChange={(val) => {
              form.setValue('contactId', val, { shouldValidate: true });
              // Another customer: the place of supply follows their GSTIN or address again.
              if (gst) form.setValue('placeOfSupply', '', { shouldDirty: true });
            }}
            onAddCustomer={() => setAddCustomerOpen(true)}
            error={form.formState.errors.contactId?.message}
          />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormDateField
              id="issueDate"
              label={tf.issueDate}
              registration={form.register('issueDate')}
              error={form.formState.errors.issueDate?.message}
            />
            <FormDateField
              id="dueDate"
              label={tf.dueDate}
              registration={form.register('dueDate', {
                onChange: () => {
                  dueDatePicked.current = true;
                },
              })}
              error={form.formState.errors.dueDate?.message}
            />
          </div>

          <DocumentCurrencyFields
            idPrefix="invoice"
            baseCurrency={entityCurrency}
            currency={watched.currency || entityCurrency || ''}
            onCurrencyChange={(next) => form.setValue('currency', next, { shouldDirty: true })}
            exchangeRate={watched.exchangeRate ?? ''}
            onExchangeRateChange={(next) => {
              rateEdited.current = true;
              form.setValue('exchangeRate', next, { shouldDirty: true });
            }}
            storedRate={stored?.exchangeRate}
            disabled={isCreditMemo}
          />

          {gst && (
            <PlaceOfSupplySelect
              id="placeOfSupply"
              value={watched.placeOfSupply ?? ''}
              onChange={(next) => form.setValue('placeOfSupply', next, { shouldDirty: true })}
              derived={preview.result?.placeOfSupply}
              showUnknownNotice={Boolean(preview.result)}
              disabled={isCreditMemo}
            />
          )}

          <div className="space-y-2">
            <Label htmlFor="reference">{tf.reference}</Label>
            <Input
              id="reference"
              placeholder={tf.referencePlaceholder}
              className="shadow-none"
              {...form.register('reference')}
            />
          </div>

          <InvoiceTemplateSelect
            entityId={entity?.id}
            value={watched.templateId}
            onChange={(templateId) => form.setValue('templateId', templateId, { shouldDirty: true })}
          />
        </>
      ),
    },
    {
      title: t.accounting.invoiceAddresses.title,
      icon: MapPin,
      content: (
        <InvoiceAddressSection
          contactId={watchedContactId}
          initialContactId={mode === 'edit' ? invoice?.contactId : null}
          billingAddress={form.watch('billingAddress')}
          shippingAddress={form.watch('shippingAddress')}
          shipToDifferent={form.watch('shipToDifferent')}
          onBillingAddressChange={setBillingAddress}
          onShippingAddressChange={setShippingAddress}
          onShipToDifferentChange={setShipToDifferent}
          notice={addressNeededNotice(salesTax, preview.result?.addressIncomplete)}
        />
      ),
    },
    ...(salesTax && !isCreditMemo
      ? [
          {
            title: td.shipFrom.title,
            icon: Landmark,
            content: (
              <ShipFromSection
                entityAddress={entityAddress}
                shipFromDifferent={Boolean(form.watch('shipFromDifferent'))}
                shipFromAddress={form.watch('shipFromAddress')}
                onShipFromDifferentChange={(next) => form.setValue('shipFromDifferent', next, { shouldDirty: true })}
                onShipFromAddressChange={(next) =>
                  form.setValue('shipFromAddress', toPostalAddressFormValue(next), { shouldDirty: true })
                }
                marketplace={{
                  value: Boolean(form.watch('marketplaceFacilitated')),
                  onChange: (next) => form.setValue('marketplaceFacilitated', next, { shouldDirty: true }),
                }}
              />
            ),
          },
        ]
      : []),
    {
      title: tf.lineItems,
      icon: ListOrdered,
      content: (
        <>
          {fields.map((field, index) => {
            const id = (name: string) => `items-${index}-${name}`;
            const line = watchedItems?.[index];
            const calculated = lineTax(index);
            const errors = lineErrors?.[index];
            const discount = Number(line?.discountPercent ?? 0);
            const discountMessage =
              Number.isFinite(discount) && (discount < 0 || discount > 100)
                ? st('sweep.weldbooks.invoiceDialog.discountPercentRange')
                : errors?.discountPercent?.message;
            return (
              <div key={field.id} className="rounded-md border border-border p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-muted-foreground">
                    {tf.itemNumber.replace('{number}', String(index + 1))}
                  </span>
                  {fields.length > 1 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive"
                      aria-label={tf.removeLine}
                      onClick={() => remove(index)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>

                {salesTax && !isCreditMemo && (
                  <ProductPicker
                    id={id('product')}
                    value={line?.productId ?? ''}
                    selectedLabel={line?.description}
                    onSelect={(product) => selectProduct(index, product)}
                  />
                )}

                <div className="space-y-2">
                  <Label htmlFor={id('description')}>{tf.description}</Label>
                  <Input
                    id={id('description')}
                    placeholder={tf.itemDescriptionPlaceholder}
                    className="shadow-none"
                    {...form.register(`items.${index}.description`)}
                  />
                  {errors?.description && (
                    <p className="text-sm text-destructive">{errors.description.message}</p>
                  )}
                </div>

                <div className={`grid grid-cols-2 gap-3 ${salesTax ? 'md:grid-cols-4' : 'md:grid-cols-5'}`}>
                  <div className="space-y-2">
                    <Label htmlFor={id('quantity')}>{tf.quantity}</Label>
                    <Input
                      id={id('quantity')}
                      type="number"
                      step="any"
                      className="shadow-none"
                      aria-invalid={Boolean(errors?.quantity)}
                      aria-describedby={errors?.quantity ? id('quantity-error') : undefined}
                      {...form.register(`items.${index}.quantity`, { valueAsNumber: true })}
                    />
                    <FormFieldError id={id('quantity-error')} message={errors?.quantity?.message} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={id('unitPrice')}>{tf.unitPrice}</Label>
                    <Input
                      id={id('unitPrice')}
                      type="number"
                      step="any"
                      min="0"
                      className="shadow-none"
                      aria-invalid={Boolean(errors?.unitPrice)}
                      aria-describedby={errors?.unitPrice ? id('unitPrice-error') : undefined}
                      {...form.register(`items.${index}.unitPrice`, { valueAsNumber: true })}
                    />
                    <FormFieldError id={id('unitPrice-error')} message={errors?.unitPrice?.message} />
                  </div>
                  {!salesTax && (
                    <LineTaxRateSelect
                      id={id('taxRate')}
                      label={labels.taxRate}
                      noTaxLabel={labels.noTax}
                      value={form.watch(`items.${index}.taxRateId`)}
                      onChange={(next) => form.setValue(`items.${index}.taxRateId`, next, { shouldValidate: true })}
                      taxRates={taxRates}
                      otherCountryRates={otherCountryRates}
                    />
                  )}
                  <div className="space-y-2">
                    <Label htmlFor={id('discountPercent')}>{tf.discountPercent}</Label>
                    <Input
                      id={id('discountPercent')}
                      type="number"
                      step="0.01"
                      min="0"
                      max="100"
                      className="shadow-none"
                      aria-invalid={Boolean(discountMessage)}
                      aria-describedby={discountMessage ? id('discountPercent-error') : undefined}
                      {...form.register(`items.${index}.discountPercent`, { valueAsNumber: true })}
                    />
                    {discountMessage && (
                      <p id={id('discountPercent-error')} className="text-sm text-destructive">
                        {discountMessage}
                      </p>
                    )}
                  </div>
                  {gst && (
                    <LineHsnSacField
                      id={id('hsnSac')}
                      label={t.weldbooksIn.gst.hsnSac}
                      placeholder={t.weldbooksIn.gst.hsnSacPlaceholder}
                      help={t.weldbooksIn.gst.hsnSacHelp}
                      error={errors?.hsnSac?.message}
                      registration={form.register(`items.${index}.hsnSac`)}
                    />
                  )}
                </div>

                {br && line && (
                  <BrLineFields
                    idPrefix={`items-${index}`}
                    value={line as Partial<BrLineValues>}
                    onChange={(patch) => setLine(index, patch)}
                    errors={brLineProblems(line as Partial<BrLineValues>, brMessages.line)}
                    disabled={isCreditMemo}
                  />
                )}

                {line && (
                  <InvoiceLineExtras
                    idPrefix={`items-${index}`}
                    salesTax={salesTax}
                    mode={isCreditMemo ? 'creditMemo' : 'invoice'}
                    value={line as SalesTaxLineValues}
                    onChange={(patch) => setLine(index, patch)}
                    customerUse={customerUse}
                    tax={calculated ? { amount: calculated.taxAmount, rate: calculated.taxRate } : null}
                    currency={displayCurrency}
                    errors={{
                      taxOverrideAmount: errors?.taxOverrideAmount?.message,
                      taxOverrideReason: errors?.taxOverrideReason?.message,
                    }}
                  />
                )}

                <div className="flex justify-end text-sm text-muted-foreground">
                  {tf.lineTotal}{' '}
                  <span className="ml-1 font-medium text-foreground">
                    {formatMoney((salesTax ? calculated?.lineTotalWithTax : calculated?.lineTotal) ?? 0, displayCurrency)}
                  </span>
                </div>
              </div>
            );
          })}

          {/* A credit memo credits lines of its invoice; a new line would not be on it. */}
          {!isCreditMemo && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="shadow-none"
              onClick={() => append({ ...emptyLine, taxRateId: defaultRateId })}
            >
              <Plus className="h-4 w-4 mr-1" />
              {tf.addItem}
            </Button>
          )}

          <FormFieldError message={form.formState.errors.items?.root?.message} />
        </>
      ),
    },
    ...(br && !isCreditMemo
      ? [
          {
            title: tbd.sectionTitle,
            icon: Landmark,
            content: (
              <BrDocumentSection
                idPrefix="invoice-br"
                direction="sales"
                contactId={watchedContactId}
                value={watched}
                errors={brDocumentProblems(watched, brMessages.document)}
                onChange={(patch) => {
                  for (const [key, value] of Object.entries(patch)) form.setValue(key as keyof InvoiceFormValues, value as never, { shouldDirty: true });
                }}
              />
            ),
          },
        ]
      : []),
    {
      title: tf.notes,
      icon: StickyNote,
      content: (
        <>
          <div className="space-y-2">
            <Label htmlFor="notes">{tf.notesLabel}</Label>
            <Textarea
              id="notes"
              placeholder={tf.notesPlaceholder}
              rows={3}
              className="shadow-none"
              {...form.register('notes')}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="internalNotes">{tf.internalNotes}</Label>
            <Textarea
              id="internalNotes"
              placeholder={tf.internalNotesPlaceholder}
              rows={3}
              className="shadow-none"
              {...form.register('internalNotes')}
            />
          </div>
        </>
      ),
    },
  ];

  // ---------------------------------------------------------------------------
  // Summary
  // ---------------------------------------------------------------------------

  // The fields are next to the summary now: it only adds up the money.
  const summaryFields: SummaryField[] = [
    { label: tf.subtotal, value: formatMoney(totals.subtotal, displayCurrency) },
    { label: labels.tax, value: formatMoney(totals.taxTotal, displayCurrency) },
    { label: tf.total, value: <span className="font-semibold">{formatMoney(totals.total, displayCurrency)}</span> },
  ];

  const { title, submitText } = invoiceFormTitles(mode, isCreditMemo, {
    tf,
    creditMemoTitle: td.form.creditMemoTitle,
    creditMemoSave: td.form.creditMemoSave,
    creditNoteName: labels.creditNote,
  });

  const previewCustomer = previewCustomerOf(
    watchedContactId,
    selectedContactData?.data as { name?: string | null; email?: string | null } | undefined,
    contactLabel,
    selectedContact?.email,
  );

  // A new invoice is saved as a draft, or saved and sent in one go.
  const canCreateAndSend = canCreateAndSendInvoice(mode, isCreditMemo);
  const sendAction = onlyWhen(canCreateAndSend, () =>
    createAndSendAction({
      label: tf.createAndSend,
      pendingText: t.accounting.sendInvoice.sending,
      detailsMissing: sendBlocked,
      pending: isPending && sending,
      onClick: () => void form.handleSubmit((values) => onSubmit(values, 'send'))(),
    }),
  );

  return (
    <>
    <InvoiceEditorLayout
      title={title}
      sections={sections}
      summaryFields={summaryFields}
      preview={
        <InvoicePreview
          values={watched}
          invoice={stored}
          customer={previewCustomer}
          calculation={preview.result ?? null}
          numberPlaceholder={tf.numberOnSave}
        />
      }
      previewLabel={tf.preview}
      summaryContent={
        <div className="space-y-3">
          <DocumentTaxPanel
            state={preview}
            salesTax={salesTax}
            currency={displayCurrency}
            taxLabel={labels.tax}
            showAddressNotice={false}
          />
          {gst && <GstTaxSplit rows={preview.result?.taxBreakdown} currency={displayCurrency} />}
          {br && (
            <BrTaxSummary
              rows={preview.result?.taxBreakdown}
              warnings={preview.result?.warnings}
              currency={displayCurrency}
              previewNote
            />
          )}
          {!salesTax && !br && <p className="text-xs text-muted-foreground">{tf.totalsPreview}</p>}
        </div>
      }
      onSubmit={form.handleSubmit((values) => onSubmit(values, 'save'))}
      isPending={isPending}
      submitText={textWhen(canCreateAndSend, tf.createDraft, submitText)}
      primaryAction={sendAction}
      backLink={isCreditMemo && invoice ? creditNoteHref(invoice.id) : '/weldbooks/invoices'}
      backText={isCreditMemo ? tf.backToCreditNotes : tf.backToInvoices}
      headerActions={
        mode === 'edit' && isCreditMemo && invoice?.status === 'draft' ? (
          <DiscardCreditMemoDraft
            invoiceId={invoice.id}
            invoiceNumber={invoice.invoiceNumber}
            originalInvoiceId={stored?.creditNoteForInvoiceId}
          />
        ) : undefined
      }
    />
    {leaveDialog}
    {/* Outside the editor's form: a submit inside the popup must not bubble into the invoice's own. */}
    <QuickAddContactDialog
      open={addCustomerOpen}
      onOpenChange={setAddCustomerOpen}
      role="customer"
      onCreated={(id) => id && form.setValue('contactId', id, { shouldValidate: true, shouldDirty: true })}
      onOpenExisting={(id) => form.setValue('contactId', id, { shouldValidate: true, shouldDirty: true })}
    />
    </>
  );
}
