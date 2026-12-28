import { Fragment, useEffect, useMemo, useRef, useState, type FocusEvent } from 'react';
import { Controller, useForm, useFieldArray } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@weldsuite/ui/components/card';
import { Separator } from '@weldsuite/ui/components/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import {
  useAccountingCustomer,
  useAccountingCustomers,
  useAccountingTaxRates,
  useAccountingAccounts,
  useBillDefaultExpenseAccount,
} from '@/hooks/queries/use-accounting-queries';
import type { BillDetail } from '@/lib/api/domains/weldbooks';
import type { BillWithTax } from '@/lib/api/domains/weldbooks-sales-tax-preview';
import { Plus, Trash2 } from 'lucide-react';
import { useDocumentTexts } from '@/lib/weldbooks/use-document-texts';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { AddressFields } from '@/components/address/address-fields';
import {
  formatPostalAddressLines,
  isPostalAddressEmpty,
  toPostalAddressFormValue,
} from '@/components/address/postal-address';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { useJurisdictionLabels } from '@/lib/weldbooks/use-jurisdiction';
import { normalizeAccountingAddress } from '@/lib/weldbooks/address';
import { addDaysToIsoDate, toCalendarDate } from '@/lib/weldbooks/format';
import { FORM_1099_ACCOUNT_BOXES, FORM_1099_OMIT, form1099BoxName } from '@/lib/weldbooks/form-1099';
import { barePercentageOptions, NO_TAX_RATE, storedLineRate } from '@/lib/weldbooks/document-tax';
import { defaultTaxRateId, taxRateLabel, taxRatesFor, type TaxRateOption } from '@/lib/weldbooks/tax-rate-options';
import { isForeignCurrency } from '@/lib/weldbooks/currencies';
import { ContactPicker } from '@/components/accounting/contact-picker';
import { DocumentCurrencyFields } from '@/components/accounting/document-currency-fields';
import { WELD_TAX_CODES } from '@/lib/weldbooks/tax-codes';
import { useLeaveGuard } from '@/app/weldbooks/components/use-leave-guard';
import { DimensionSelects } from '@/app/weldbooks/invoices/components/dimension-selects';
import { QuickAddContactDialog } from '@/app/weldbooks/customers/components/quick-add-contact-dialog';
import {
  LineCell,
  LineRemoveCell,
  LineRow,
  LineTable,
  LineTableBody,
  LineTableHead,
  LineTableHeader,
} from '@/app/weldbooks/components/line-table';
import { cn } from '@/lib/utils';
import { TableRow } from '@weldsuite/ui/components/table';
import { AccountCombobox } from '@/app/weldbooks/journal/components/account-combobox';
import { ProjectSelect } from '@/components/weldflow/project-select';
import { DocumentTaxPanel } from '@/app/weldbooks/invoices/components/document-tax-panel';
import { GstTaxSplit } from '@/app/weldbooks/invoices/components/gst-fields';
import { useDocumentTaxPreview } from '@/app/weldbooks/invoices/components/use-document-tax-preview';
import { buildBillPayload, type BillPayload } from './bill-payload';
import { BrDocumentSection, BrLineFields, BrTaxSummary } from '@/app/weldbooks/invoices/components/br-fields';
import {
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
import { toTaxFormLine } from '@/lib/weldbooks/document-tax-form';

export type { BillPayload };

/**
 * Line amount inputs drop the browser spinner and select their value on focus,
 * so typing over the default 1 replaces it instead of making it 13.
 */
const LINE_NUMBER_INPUT =
  'tabular-nums @4xl:text-right [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none';
const LINE_SELECT_TRIGGER = 'w-full min-w-0 *:data-[slot=select-value]:block *:data-[slot=select-value]:truncate';
const selectOnFocus = (e: FocusEvent<HTMLInputElement>) => e.currentTarget.select();

const addressSchema = z.object({
  line1: z.string().optional(),
  line2: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  country: z.string().optional(),
  county: z.string().optional(),
});

function createBillFormSchema(st: (key: string) => string, brMessages: { line: BrLineMessages; document: BrDocumentMessages }) {
  const lineItemSchema = z
    .object({
    description: z.string().min(1, st('sweep.weldbooks.billForm.descriptionRequired')),
    quantity: z.coerce.number<number>(st('sweep.weldbooks.billForm.quantityMin')).min(0.01, st('sweep.weldbooks.billForm.quantityMin')),
    unitPrice: z.coerce.number<number>(st('sweep.weldbooks.billForm.unitPriceMin')).min(0, st('sweep.weldbooks.billForm.unitPriceMin')),
    unit: z.string().optional(),
    discountPercent: z.coerce.number<number>().min(0).max(100).optional(),
    taxRateId: z.string().optional(),
    vendorTaxRate: z.string().default(''),
    accountId: z.string().optional(),
    taxCode: z.string().default(''),
    accrueUseTax: z.boolean().default(false),
    form1099Box: z.string().default(''),
    classId: z.string().default(''),
    locationId: z.string().default(''),
    /** The WeldFlow project the line's cost belongs to (FLOW-019); empty = none. */
    projectId: z.string().default(''),
    ...brLineFields,
  })
    .superRefine(brLineChecks(brMessages.line));

  return z
    .object({
    ...brDocumentFields,
    contactId: z.string().min(1, st('sweep.weldbooks.billForm.supplierRequired')),
    issueDate: z.string().min(1, st('sweep.weldbooks.billForm.issueDateRequired')),
    dueDate: z.string().min(1, st('sweep.weldbooks.billForm.dueDateRequired')),
    externalReference: z.string().optional(),
    notes: z.string().optional(),
    internalNotes: z.string().optional(),
    currency: z.string().default(''),
    exchangeRate: z.string().default(''),
    vendorAddress: addressSchema,
    deliveryDifferent: z.boolean().default(false),
    deliveryAddress: addressSchema,
    items: z.array(lineItemSchema).min(1, st('sweep.weldbooks.billForm.atLeastOneLineItem')),
    })
    .superRefine(brDocumentChecks(brMessages.document));
}

type BillFormValues = z.infer<ReturnType<typeof createBillFormSchema>>;

export interface BillPrefill {
  contactName?: string | null;
  externalReference?: string | null;
  issueDate?: string | null;
  dueDate?: string | null;
  currency?: string | null;
  items?: Array<{
    description?: string;
    quantity?: string | number;
    unitPrice?: string | number;
    taxRate?: string | number | null;
    sortOrder?: number;
  }>;
  subtotal?: number | null;
  taxTotal?: number | null;
  total?: number | null;
  sourceDocumentId?: string;
  matchedContactId?: string | null;
  confidence?: { overall?: number; fields?: Record<string, number> };
}

interface BillFormProps {
  mode: 'add' | 'edit';
  bill?: BillDetail;
  prefill?: BillPrefill;
  /** A new bill starts with this supplier picked (the contact panel's "New bill"). */
  initialContactId?: string;
  /** `allowLeave` is called before leaving the page for the saved bill, so nothing asks about unsaved work. */
  onSubmit: (data: BillPayload, allowLeave: () => void) => void;
  isSubmitting?: boolean;
}

const emptyItem = {
  description: '',
  quantity: 1,
  unitPrice: 0,
  unit: '',
  discountPercent: 0,
  taxRateId: '',
  vendorTaxRate: '',
  accountId: '',
  taxCode: '',
  accrueUseTax: false,
  form1099Box: '',
  classId: '',
  locationId: '',
  projectId: '',
  ...EMPTY_BR_LINE,
};

/** Select value of the default tax code / 1099 box; never stored. */
const DEFAULT = '__default__';

/** The lines of an invoice read by the scanner, as form lines; null when it found none. */
function prefilledItemsOf(items: BillPrefill['items']) {
  if (!items || items.length === 0) return null;
  return items.map((item) => ({
    ...emptyItem,
    description: item.description ?? '',
    quantity: Number(item.quantity ?? 1),
    unitPrice: Number(item.unitPrice ?? 0),
  }));
}

/** The form's lines as the tax preview takes them; Brazil adds the fiscal details of each line. */
function billTaxLines<
  T extends Parameters<typeof toTaxFormLine>[0] & {
    description: string;
    quantity?: number;
    unitPrice?: number;
    discountPercent?: number;
    vendorTaxRate?: string;
    taxCode?: string;
    accrueUseTax?: boolean;
  },
>(items: readonly T[] | undefined, br: boolean) {
  return (items ?? []).map((item) => {
    const fiscal = br ? toTaxFormLine(item) : null;
    return {
      description: item.description,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      discountPercent: item.discountPercent,
      taxRateId: item.taxRateId,
      vendorTaxRate: item.vendorTaxRate,
      taxCode: item.taxCode,
      accrueUseTax: item.accrueUseTax,
      ...(fiscal ? { ncm: fiscal.ncm, cfop: fiscal.cfop, fiscalData: fiscal.fiscalData } : {}),
    };
  });
}

/** The account picker's placeholder: names the account a line without one is booked to, if there is one. */
function defaultAccountPlaceholder(
  account: { code: string; name: string } | null,
  template: string,
  none: string,
): string {
  return account ? template.replace('{account}', `${account.code} — ${account.name}`) : none;
}

/** A list that has finished loading and came back empty. */
function isEmptyLoadedList(loading: boolean, data: unknown, items: readonly unknown[]): boolean {
  return !loading && !!data && items.length === 0;
}

type StoredBillItem = NonNullable<BillWithTax['items']>[number];

/** A stored bill line as form values. */
function storedItemValues(item: StoredBillItem) {
  return {
    description: item.description,
    quantity: Number(item.quantity ?? 1),
    unitPrice: Number(item.unitPrice ?? 0),
    unit: item.unit ?? '',
    discountPercent: Number(item.discountPercent ?? 0),
    taxRateId: storedLineRate(item) ?? '',
    // A US bill keeps the vendor's tax as a plain rate on the line.
    vendorTaxRate: !item.taxRateId && Number(item.taxRate ?? 0) > 0 ? String(Number(item.taxRate)) : '',
    accountId: item.accountId ?? '',
    taxCode: item.taxCode ?? '',
    accrueUseTax: Boolean(item.accrueUseTax),
    form1099Box: item.form1099Box ?? '',
    classId: item.classId ?? '',
    locationId: item.locationId ?? '',
    projectId: item.projectId ?? '',
    ...brLineValuesFromStored(item),
  };
}

export function BillForm({ mode, bill, prefill, initialContactId, onSubmit, isSubmitting }: Readonly<BillFormProps>) {
  const { t } = useI18n();
  const st = useTranslations();
  const { formatMoney, today: localToday, entity, entityCurrency } = useWeldbooksFormat();
  const { labels, features } = useJurisdictionLabels();
  const tb = t.accounting.billForm;
  const td = useDocumentTexts();
  const submitLabel = mode === 'add' ? tb.createBill : tb.updateBill;
  const tbd = t.weldbooksBr.document;
  const brMessages = useMemo(
    () => ({
      line: { ncm: tbd.errors.ncm, cfop: tbd.errors.cfop, cest: tbd.errors.cest, percent: tbd.errors.percent, issRate: tbd.errors.issRate },
      document: { iss: tbd.errors.iss, irrf: tbd.errors.irrf, inss: tbd.errors.inss, accessKey: tbd.errors.accessKey },
    }),
    [tbd.errors],
  );
  const billFormSchema = useMemo(() => createBillFormSchema(st, brMessages), [st, brMessages]);
  // Brazil: NCM / CFOP and fiscal details per line, withholdings and the NF-e access key per bill.
  const br = features.brTaxReturn;
  // The picker searches the server as you type; this one row only tells whether there is any supplier at all.
  const { data: contactsData, isLoading: contactsLoading } = useAccountingCustomers({ role: 'supplier', pageSize: 1 });
  const { data: taxRatesData } = useAccountingTaxRates();
  const { data: accountsData } = useAccountingAccounts({ type: 'expense' });

  const contacts = contactsData?.data ?? [];
  // Suppliers have loaded and there are none: the picker offers to add the first one instead.
  const noSuppliers = isEmptyLoadedList(contactsLoading, contactsData, contacts);
  const [addSupplierOpen, setAddSupplierOpen] = useState(false);
  // A bill takes purchase (and both) rates only.
  const taxRates = useMemo(
    (): TaxRateOption[] => {
      const items = (bill as BillWithTax | undefined)?.items;
      return [
        ...taxRatesFor(taxRatesData?.data ?? [], 'purchase', items?.map((item) => item.taxRateId)),
        ...barePercentageOptions(items),
      ];
    },
    [taxRatesData, bill],
  );
  // New lines start with the workspace's default rate (a purchase twin of it), except on US sales tax.
  const defaultRateId = useMemo(
    () => (features.salesTax ? null : defaultTaxRateId(taxRatesData?.data, 'purchase')),
    [features.salesTax, taxRatesData],
  );
  const accounts = accountsData?.data ?? [];

  const stored = bill as unknown as BillWithTax | undefined;
  const today = localToday();
  const defaultDue = addDaysToIsoDate(today, 30);

  const prefilledItems = prefilledItemsOf(prefill?.items);

  const deliveryStored = normalizeAccountingAddress(stored?.deliveryAddress);

  const form = useForm({
    resolver: zodResolver(billFormSchema),
    defaultValues: {
      contactId: bill?.contactId ?? prefill?.matchedContactId ?? initialContactId ?? '',
      issueDate: toCalendarDate(bill?.issueDate) ?? toCalendarDate(prefill?.issueDate) ?? today,
      dueDate: toCalendarDate(bill?.dueDate) ?? toCalendarDate(prefill?.dueDate) ?? defaultDue,
      externalReference: bill?.externalReference ?? prefill?.externalReference ?? '',
      notes: bill?.notes ?? '',
      internalNotes: bill?.internalNotes ?? '',
      // The supplier's currency, else the entity's: set once the supplier or the entity is known.
      currency: bill?.currency ?? prefill?.currency?.toUpperCase() ?? '',
      exchangeRate: '',
      vendorAddress: toPostalAddressFormValue(normalizeAccountingAddress(bill?.vendorAddress)),
      deliveryDifferent: Boolean(deliveryStored),
      deliveryAddress: toPostalAddressFormValue(deliveryStored),
      ...brDocumentValuesFromStored(stored?.fiscalData),
      items: stored?.items?.length
        ? stored.items.map(storedItemValues)
        : prefilledItems ?? [{ ...emptyItem }],
    },
  });

  const { allowLeave, leaveDialog } = useLeaveGuard(() => form.getValues());

  const { fields, append, remove, update } = useFieldArray({
    control: form.control,
    name: 'items',
  });

  /** The user typed in (or emptied) the exchange rate: an emptied one resets it to the rate of the issue date. */
  const rateEdited = useRef(false);

  // A new bill's untouched lines take the default rate once the rates have loaded.
  const defaultRateApplied = useRef(false);
  useEffect(() => {
    if (mode !== 'add' || !defaultRateId || defaultRateApplied.current) return;
    defaultRateApplied.current = true;
    form.getValues('items').forEach((item, index) => {
      if (!item.taxRateId) update(index, { ...item, taxRateId: defaultRateId });
    });
  }, [mode, defaultRateId, form, update]);

  const watched = form.watch();
  const watchedItems = watched.items;
  const baseCurrency = entityCurrency ?? undefined;
  const displayCurrency = watched.currency || bill?.currency || baseCurrency;

  // The server calculates the totals and each line's tax (and the use tax on the lines marked for it).
  const { salesTax, preview, totals, lineTax } = useDocumentTaxPreview({
    kind: 'bill',
    contactId: watched.contactId,
    issueDate: watched.issueDate,
    currency: displayCurrency ?? undefined,
    billingAddress: watched.vendorAddress,
    deliveryAddress: watched.deliveryDifferent ? watched.deliveryAddress : null,
    lines: billTaxLines(watchedItems, br),
    fiscalData: br ? brDocumentPayload(watched, { bill: true }) : undefined,
  });
  // The account a line without one of its own is booked to: the bill's own (when it exists), else the supplier's.
  const { data: fetchedDefaultAccount } = useBillDefaultExpenseAccount(watched.contactId, { enabled: mode === 'add' });
  const defaultAccount = stored?.defaultExpenseAccount ?? fetchedDefaultAccount ?? null;
  const accountPlaceholder = defaultAccountPlaceholder(defaultAccount, tb.defaultAccount, tb.none);
  // Every line can carry a WeldFlow project (FLOW-019), so the options row is always there.
  const showLineOptions = true;

  // Copy the supplier's billing address in when the supplier changes (not
  // when an existing bill is opened).
  const watchedContactId = watched.contactId;
  const { data: contactData } = useAccountingCustomer(watchedContactId);
  const prefilledFor = useRef<string | null>(mode === 'edit' ? (bill?.contactId ?? null) : null);
  useEffect(() => {
    const contact = contactData?.data;
    if (!watchedContactId || !contact || contact.id !== watchedContactId) return;
    if (prefilledFor.current === watchedContactId) return;
    prefilledFor.current = watchedContactId;
    form.setValue(
      'vendorAddress',
      toPostalAddressFormValue(normalizeAccountingAddress(contact.billingAddress)),
      { shouldDirty: true },
    );
    // A new bill is in the supplier's currency (else the entity's) until the user picks one.
    if (mode === 'add' && !form.getFieldState('currency').isDirty && contact.currency) {
      form.setValue('currency', contact.currency.toUpperCase());
    }
  }, [watchedContactId, contactData, form, mode]);

  // A new bill is due after the supplier's payment terms (else 30 days), counted from the issue
  // date, until the user picks a due date by hand. A due date read from the document stays.
  const supplierTerms = contactData?.data?.id === watchedContactId ? contactData?.data?.paymentTermsDays : undefined;
  const watchedIssueDate = watched.issueDate;
  useEffect(() => {
    if (mode !== 'add' || supplierTerms == null || prefill?.dueDate || form.getFieldState('dueDate').isDirty) return;
    if (!watchedIssueDate) return;
    form.setValue('dueDate', addDaysToIsoDate(watchedIssueDate, supplierTerms));
  }, [mode, supplierTerms, watchedIssueDate, prefill?.dueDate, form]);

  // Until a currency is known, the entity's: it loads after the form on a first visit.
  useEffect(() => {
    if (!form.getValues('currency') && baseCurrency) form.setValue('currency', baseCurrency);
  }, [baseCurrency, form]);

  const submit = (values: BillFormValues) => {
    onSubmit(
      buildBillPayload(values, {
        mode,
        salesTax,
        form1099: features.form1099,
        br,
        // An emptied rate field on a foreign bill: back to the rate of the issue date.
        resetExchangeRate: mode === 'edit' && rateEdited.current,
      }),
      allowLeave,
    );
  };

  const entityAddressLines = formatPostalAddressLines(normalizeAccountingAddress(entity?.address));
  const lineCostLabel = salesTax ? td.bill.lineCostWithTax : tb.lineTotal;

  return (
    <>
    <form onSubmit={form.handleSubmit(submit)} className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>{tb.billDetails}</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="contactId">{labels.supplier}</Label>
            {noSuppliers ? (
              <div className="flex items-center justify-between gap-3 min-h-9 rounded-md border border-dashed border-border pr-1 pl-3">
                <span className="text-sm text-muted-foreground">{t.accounting.contacts.noSuppliersYet}</span>
                <Button type="button" variant="outline" size="sm" className="h-7" onClick={() => setAddSupplierOpen(true)}>
                  {t.accounting.contacts.addSupplierTitle}
                </Button>
              </div>
            ) : (
              <ContactPicker
                id="contactId"
                role="supplier"
                value={form.watch('contactId')}
                onChange={(val) => form.setValue('contactId', val, { shouldValidate: true })}
                placeholder={tb.selectSupplier}
                searchPlaceholder={t.accounting.suppliersPage.searchPlaceholder}
                invalid={Boolean(form.formState.errors.contactId)}
              />
            )}
            {form.formState.errors.contactId && (
              <p className="text-sm text-destructive">{form.formState.errors.contactId.message}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="externalReference">{tb.externalReference}</Label>
            <Input
              id="externalReference"
              placeholder={tb.supplierInvoiceNumber}
              {...form.register('externalReference')}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="issueDate">{tb.issueDate}</Label>
            <Input id="issueDate" type="date" {...form.register('issueDate')} />
            {form.formState.errors.issueDate && (
              <p className="text-sm text-destructive">{form.formState.errors.issueDate.message}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="dueDate">{tb.dueDate}</Label>
            <Input id="dueDate" type="date" {...form.register('dueDate')} />
            {form.formState.errors.dueDate && (
              <p className="text-sm text-destructive">{form.formState.errors.dueDate.message}</p>
            )}
          </div>

          <div className="md:col-span-2">
            <DocumentCurrencyFields
              idPrefix="bill"
              baseCurrency={baseCurrency}
              currency={watched.currency || baseCurrency || ''}
              onCurrencyChange={(next) => form.setValue('currency', next, { shouldDirty: true })}
              exchangeRate={watched.exchangeRate ?? ''}
              onExchangeRateChange={(next) => {
                rateEdited.current = true;
                form.setValue('exchangeRate', next, { shouldDirty: true });
              }}
              storedRate={isForeignCurrency(baseCurrency, watched.currency) ? stored?.exchangeRate : null}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{labels.supplierAddress}</CardTitle>
          <p className="text-sm text-muted-foreground">{tb.vendorAddressHelp}</p>
        </CardHeader>
        <CardContent>
          <Controller
            control={form.control}
            name="vendorAddress"
            render={({ field }) => (
              <AddressFields idPrefix="vendor" value={field.value} onChange={field.onChange} />
            )}
          />
        </CardContent>
      </Card>

      {salesTax && (
        <Card>
          <CardHeader>
            <CardTitle>{td.bill.deliveryTitle}</CardTitle>
            <p className="text-sm text-muted-foreground">{td.bill.deliveryHelp}</p>
          </CardHeader>
          <CardContent className="space-y-3">
            <label className="flex items-center gap-2 text-sm" htmlFor="deliveryDifferent">
              <Checkbox
                id="deliveryDifferent"
                checked={watched.deliveryDifferent}
                onCheckedChange={(checked) => {
                  const next = checked === true;
                  form.setValue('deliveryDifferent', next, { shouldDirty: true });
                  if (next && isPostalAddressEmpty(form.getValues('deliveryAddress'))) {
                    form.setValue('deliveryAddress', toPostalAddressFormValue(normalizeAccountingAddress(entity?.address)));
                  }
                }}
              />
              {td.bill.deliveryDifferent}
            </label>
            {watched.deliveryDifferent ? (
              <Controller
                control={form.control}
                name="deliveryAddress"
                render={({ field }) => (
                  <AddressFields idPrefix="delivery" value={field.value} onChange={field.onChange} />
                )}
              />
            ) : (
              <p className="text-xs text-muted-foreground">
                {entityAddressLines.length > 0
                  ? td.shipFrom.originDefault.replace('{address}', entityAddressLines.join(', '))
                  : td.shipFrom.originNone}
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>{tb.lineItems}</CardTitle>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => append({ ...emptyItem, taxRateId: defaultRateId ?? '' })}
          >
            <Plus className="h-4 w-4 mr-1" />
            {tb.addLine}
          </Button>
        </CardHeader>
        <CardContent>
          {form.formState.errors.items?.root && (
            <p className="text-sm text-destructive mb-2">
              {form.formState.errors.items.root.message}
            </p>
          )}
          {salesTax && <p className="mb-3 text-xs text-muted-foreground">{td.bill.costNote}</p>}
          <LineTable>
            <LineTableHeader>
              <TableRow>
                <LineTableHead>{tb.description}</LineTableHead>
                <LineTableHead className="w-[80px]">{tb.qty}</LineTableHead>
                <LineTableHead className="w-[110px]">{tb.unitPrice}</LineTableHead>
                <LineTableHead className="w-[80px]">{tb.discountPercent}</LineTableHead>
                <LineTableHead className="w-[15%]">{salesTax ? td.bill.vendorTax : labels.taxRate}</LineTableHead>
                <LineTableHead className="w-[18%]">{tb.account}</LineTableHead>
                <LineTableHead className="w-[110px] text-right">{lineCostLabel}</LineTableHead>
                <LineTableHead className="w-[52px]" />
              </TableRow>
            </LineTableHeader>
            <LineTableBody>
              {fields.map((field, index) => {
                const line = watchedItems?.[index];
                const calculated = lineTax(index);
                const lineErrors = form.formState.errors.items?.[index];
                const lineTotal = salesTax ? calculated?.lineTotalWithTax : calculated?.lineTotal;
                const account = accounts.find((acc) => acc.id === line?.accountId);
                const accountBox = account?.form1099Box
                  ? account.form1099Box === FORM_1099_OMIT
                    ? td.bill.form1099Omit
                    : form1099BoxName(account.form1099Box)
                  : null;
                return (
                  <Fragment key={field.id}>
                    <LineRow className={cn(showLineOptions && 'border-b-0 @4xl:border-b')}>
                      <LineCell label={tb.description}>
                        <Input
                          placeholder={tb.description}
                          aria-label={tb.description}
                          {...form.register(`items.${index}.description`)}
                        />
                        {form.formState.errors.items?.[index]?.description && (
                          <p className="text-xs text-destructive mt-1">
                            {form.formState.errors.items[index].description?.message}
                          </p>
                        )}
                      </LineCell>
                      <LineCell label={tb.qty} className="col-span-2">
                        <Input
                          type="number"
                          step="any"
                          min="0"
                          className={LINE_NUMBER_INPUT}
                          onFocus={selectOnFocus}
                          aria-label={tb.qty}
                          aria-invalid={Boolean(lineErrors?.quantity)}
                          aria-describedby={lineErrors?.quantity ? `bill-${index}-quantity-error` : undefined}
                          {...form.register(`items.${index}.quantity`, { valueAsNumber: true })}
                        />
                        {lineErrors?.quantity && (
                          <p id={`bill-${index}-quantity-error`} className="text-xs text-destructive mt-1">
                            {lineErrors.quantity.message}
                          </p>
                        )}
                      </LineCell>
                      <LineCell label={tb.unitPrice} className="col-span-2">
                        <Input
                          type="number"
                          step="any"
                          min="0"
                          className={LINE_NUMBER_INPUT}
                          onFocus={selectOnFocus}
                          aria-label={tb.unitPrice}
                          aria-invalid={Boolean(lineErrors?.unitPrice)}
                          aria-describedby={lineErrors?.unitPrice ? `bill-${index}-unitPrice-error` : undefined}
                          {...form.register(`items.${index}.unitPrice`, { valueAsNumber: true })}
                        />
                        {lineErrors?.unitPrice && (
                          <p id={`bill-${index}-unitPrice-error`} className="text-xs text-destructive mt-1">
                            {lineErrors.unitPrice.message}
                          </p>
                        )}
                      </LineCell>
                      <LineCell label={tb.discountPercent} className="col-span-2">
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          max="100"
                          className={LINE_NUMBER_INPUT}
                          onFocus={selectOnFocus}
                          aria-label={tb.discountPercent}
                          {...form.register(`items.${index}.discountPercent`, {
                            valueAsNumber: true,
                          })}
                        />
                      </LineCell>
                      <LineCell label={salesTax ? td.bill.vendorTax : labels.taxRate} className="@md:col-span-3">
                        {salesTax ? (
                          <Input
                            type="number"
                            step="0.0001"
                            min="0"
                            inputMode="decimal"
                            className={LINE_NUMBER_INPUT}
                            onFocus={selectOnFocus}
                            aria-label={td.bill.vendorTax}
                            placeholder="0"
                            {...form.register(`items.${index}.vendorTaxRate`)}
                          />
                        ) : (
                          <Select
                            value={form.watch(`items.${index}.taxRateId`) || NO_TAX_RATE}
                            onValueChange={(val) =>
                              form.setValue(`items.${index}.taxRateId`, val === NO_TAX_RATE ? '' : val, { shouldDirty: true })
                            }
                          >
                            <SelectTrigger className={LINE_SELECT_TRIGGER} aria-label={labels.taxRate}>
                              <SelectValue placeholder={labels.noTax} />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={NO_TAX_RATE}>{labels.noTax}</SelectItem>
                              {taxRates.map((tr) => (
                                <SelectItem key={tr.id} value={tr.id}>
                                  {taxRateLabel(tr)}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                      </LineCell>
                      <LineCell label={tb.account} className="@md:col-span-3">
                        <AccountCombobox
                          accounts={accounts}
                          aria-label={tb.account}
                          value={line?.accountId ?? ''}
                          onChange={(accountId) => form.setValue(`items.${index}.accountId`, accountId, { shouldDirty: true })}
                          placeholder={accountPlaceholder}
                          clearLabel={accountPlaceholder}
                          searchPlaceholder={t.accounting.journalEntry.searchAccount}
                          emptyText={t.accounting.journalEntry.noAccountFound}
                          className={LINE_SELECT_TRIGGER}
                        />
                      </LineCell>
                      <LineCell label={lineCostLabel} className="font-medium tabular-nums @4xl:text-right">
                        {formatMoney(lineTotal ?? 0, displayCurrency)}
                      </LineCell>
                      <LineRemoveCell>
                        {fields.length > 1 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={td.bill.removeLine}
                            onClick={() => remove(index)}
                          >
                            <Trash2 className="h-4 w-4 text-muted-foreground" />
                          </Button>
                        )}
                      </LineRemoveCell>
                    </LineRow>

                    {showLineOptions && (
                      <LineRow className="@4xl:bg-muted/30 @4xl:hover:bg-muted/30" data-testid={`bill-line-${index}-options`}>
                        <LineCell colSpan={8}>
                          {br && line && (
                            <div className="mb-3">
                              <BrLineFields
                                idPrefix={`bill-${index}`}
                                value={line as Partial<BrLineValues>}
                                onChange={(patch) => {
                                  for (const [key, value] of Object.entries(patch)) {
                                    form.setValue(`items.${index}.${key}` as `items.${number}.ncm`, value as never, { shouldDirty: true });
                                  }
                                }}
                                errors={brLineProblems(line as Partial<BrLineValues>, brMessages.line)}
                              />
                            </div>
                          )}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            {salesTax && (
                              <div className="space-y-1.5">
                                <Label htmlFor={`bill-${index}-taxCode`} className="text-xs">
                                  {td.bill.taxCode}
                                </Label>
                                <Select
                                  value={line?.taxCode || DEFAULT}
                                  onValueChange={(val) =>
                                    form.setValue(`items.${index}.taxCode`, val === DEFAULT ? '' : val, { shouldDirty: true })
                                  }
                                >
                                  <SelectTrigger id={`bill-${index}-taxCode`} className="shadow-none" aria-label={td.bill.taxCode}>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={DEFAULT}>
                                      {td.line.taxCodeDefault.replace('{code}', td.taxCodes.general)}
                                    </SelectItem>
                                    {WELD_TAX_CODES.map((code) => (
                                      <SelectItem key={code} value={code}>
                                        {td.taxCodes[code]}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            )}
                            {salesTax && (
                              <div className="space-y-1">
                                <label
                                  className="flex items-center gap-2 text-sm lg:pt-6"
                                  htmlFor={`bill-${index}-accrueUseTax`}
                                >
                                  <Checkbox
                                    id={`bill-${index}-accrueUseTax`}
                                    checked={Boolean(line?.accrueUseTax)}
                                    onCheckedChange={(checked) =>
                                      form.setValue(`items.${index}.accrueUseTax`, checked === true, { shouldDirty: true })
                                    }
                                  />
                                  {td.bill.accrueUseTax}
                                </label>
                                <p className="text-xs text-muted-foreground">{td.bill.accrueUseTaxHelp}</p>
                              </div>
                            )}
                            {features.form1099 && (
                              <div className="space-y-1.5">
                                <Label htmlFor={`bill-${index}-1099`} className="text-xs">
                                  {td.bill.form1099Box}
                                </Label>
                                <Select
                                  value={line?.form1099Box || DEFAULT}
                                  onValueChange={(val) =>
                                    form.setValue(`items.${index}.form1099Box`, val === DEFAULT ? '' : val, { shouldDirty: true })
                                  }
                                >
                                  <SelectTrigger id={`bill-${index}-1099`} className="shadow-none" aria-label={td.bill.form1099Box}>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={DEFAULT}>
                                      {accountBox
                                        ? td.bill.form1099Default.replace('{box}', accountBox)
                                        : td.bill.form1099DefaultNone}
                                    </SelectItem>
                                    <SelectItem value={FORM_1099_OMIT}>{td.bill.form1099Omit}</SelectItem>
                                    {FORM_1099_ACCOUNT_BOXES.map((box) => (
                                      <SelectItem key={box.code} value={box.code}>
                                        {form1099BoxName(box.code)}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                            )}
                            <DimensionSelects
                              idPrefix={`bill-${index}`}
                              classId={line?.classId ?? ''}
                              locationId={line?.locationId ?? ''}
                              onClassChange={(value) => form.setValue(`items.${index}.classId`, value, { shouldDirty: true })}
                              onLocationChange={(value) =>
                                form.setValue(`items.${index}.locationId`, value, { shouldDirty: true })
                              }
                              className="contents"
                            />
                            <div className="space-y-1.5">
                              <Label htmlFor={`bill-${index}-project`} className="text-xs">
                                {t.flowFinance.projectTag.label}
                              </Label>
                              <ProjectSelect
                                id={`bill-${index}-project`}
                                value={line?.projectId || null}
                                onChange={(value) =>
                                  form.setValue(`items.${index}.projectId`, value ?? '', { shouldDirty: true })
                                }
                              />
                            </div>
                          </div>
                        </LineCell>
                      </LineRow>
                    )}
                  </Fragment>
                );
              })}
            </LineTableBody>
          </LineTable>

          <Separator className="my-4" />

          <div className="flex justify-end">
            <div className="w-full sm:w-72 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">{tb.subtotal}</span>
                <span>{formatMoney(totals.subtotal, displayCurrency)}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">{salesTax ? td.bill.vendorTaxLabel : labels.tax}</span>
                <span>{formatMoney(totals.taxTotal, displayCurrency)}</span>
              </div>
              <Separator />
              <div className="flex justify-between font-semibold">
                <span>{tb.total}</span>
                <span>{formatMoney(totals.total, displayCurrency)}</span>
              </div>
              <DocumentTaxPanel
                state={preview}
                salesTax={salesTax}
                currency={displayCurrency}
                taxLabel={labels.tax}
                kind="bill"
                className="space-y-2 pt-2"
              />
              {features.gstReturn && <GstTaxSplit rows={preview.result?.taxBreakdown} currency={displayCurrency} />}
              {br && (
                <BrTaxSummary
                  rows={preview.result?.taxBreakdown}
                  warnings={preview.result?.warnings}
                  currency={displayCurrency}
                  previewNote
                />
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {br && (
        <Card>
          <CardHeader>
            <CardTitle>{tbd.sectionTitle}</CardTitle>
          </CardHeader>
          <CardContent>
            <BrDocumentSection
              idPrefix="bill-br"
              direction="purchase"
              value={watched}
              errors={brDocumentProblems(watched, brMessages.document)}
              onChange={(patch) => {
                for (const [key, value] of Object.entries(patch)) {
                  form.setValue(key as 'brIrrf', value as never, { shouldDirty: true });
                }
              }}
            />
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{tb.notes}</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="notes">{tb.notesVisibleToSupplier}</Label>
            <Textarea id="notes" rows={3} {...form.register('notes')} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="internalNotes">{tb.internalNotes}</Label>
            <Textarea id="internalNotes" rows={3} {...form.register('internalNotes')} />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end gap-2">
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? tb.saving : submitLabel}
        </Button>
      </div>
    </form>
    {leaveDialog}
    {/* Outside the form: a submit inside the popup must not bubble into the bill's own. */}
    <QuickAddContactDialog
      open={addSupplierOpen}
      onOpenChange={setAddSupplierOpen}
      role="supplier"
      onCreated={(id) => id && form.setValue('contactId', id, { shouldValidate: true, shouldDirty: true })}
      onOpenExisting={(id) => form.setValue('contactId', id, { shouldValidate: true, shouldDirty: true })}
    />
    </>
  );
}
