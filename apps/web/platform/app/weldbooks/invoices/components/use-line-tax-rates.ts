import { useEffect, useMemo, useRef } from 'react';
import { useAccountingTaxRates } from '@/hooks/queries/use-accounting-queries';
import { useKorStatus, useOssStatus } from '@/hooks/queries/use-weldbooks-sales-queries';
import type { OssRateOption } from '@/lib/api/domains/weldbooks-sales';
import { barePercentage, barePercentageOptions } from '@/lib/weldbooks/document-tax';
import { euKorExempt } from '@/lib/weldbooks/eu-kor';
import { isOssRateId, matchingOssRate, parseOssRateId } from '@/lib/weldbooks/oss';
import { defaultTaxRateId, taxRatesFor, type TaxRateOption } from '@/lib/weldbooks/tax-rate-options';

interface LineTaxRatesArgs {
  /** A new invoice: its untouched lines take the default rate. */
  isNew: boolean;
  /** An edited invoice is not counted twice in the scheme's turnover. */
  invoiceId?: string;
  issueDate: string;
  /** The Dutch small-business scheme (KOR) can apply to this document. */
  smallBusinessScheme: boolean;
  /** US sales tax: the server works the tax out, lines take no rate. */
  salesTax: boolean;
  /** The country it is delivered to; undefined while the customer is still loading. */
  buyerCountry: string | undefined;
  /** The customer is a consumer in another EU country (One-Stop Shop). */
  consumerAbroad: boolean;
  /** The company: its small-business scheme in other EU countries (EU-KOR) takes the VAT off for consumers there. */
  entity: Parameters<typeof euKorExempt>[0];
  /** A credit note keeps the rates of its invoice. */
  isCreditMemo: boolean;
  /** Rates the document already uses, with their percentage: they stay in the list. */
  usedRates?: { taxRateId?: string | null; taxRate?: string | null }[];
  /** The rate on each line now, and how to change it. */
  lineRateIds: () => (string | null | undefined)[];
  setLineRate: (index: number, taxRateId: string | null) => void;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const NO_RATES: OssRateOption[] = [];

/** The other countries' rates a stored document has that are not among the ones to choose from (a credit note, a customer that changed). */
function storedOssRates(used: LineTaxRatesArgs['usedRates'], rates: readonly OssRateOption[]): OssRateOption[] {
  const stored = new Map<string, OssRateOption>();
  for (const { taxRateId, taxRate } of used ?? []) {
    if (!isOssRateId(taxRateId) || rates.some((rate) => rate.id === taxRateId)) continue;
    const named = parseOssRateId(taxRateId);
    if (named) stored.set(taxRateId, { id: taxRateId, name: '', rate: String(Number(taxRate ?? 0)), ...named });
  }
  return [...stored.values()];
}

/** The VAT rates a sales invoice's lines choose from, the one a new line starts with, and the KOR's state. */
export function useLineTaxRates(args: Readonly<LineTaxRatesArgs>) {
  const { isNew, invoiceId, issueDate, smallBusinessScheme, salesTax, buyerCountry, consumerAbroad, entity } = args;
  const { isCreditMemo, usedRates, lineRateIds, setLineRate } = args;
  const { data: taxRatesData } = useAccountingTaxRates();
  const allRates = taxRatesData?.data;
  const defaultRateApplied = useRef(false);

  // The scheme on the invoice's date: no VAT rate to choose, and the turnover against the limit.
  const usesKor = smallBusinessScheme && !isCreditMemo && ISO_DAY.test(issueDate);
  const korQuery = useKorStatus({ date: issueDate, exceptInvoiceId: invoiceId }, { enabled: usesKor });
  const kor = usesKor ? korQuery.data : undefined;
  const korActive = Boolean(kor?.active);
  const korPending = usesKor && korQuery.isPending;

  // A consumer in another EU country: the VAT of their country when the company is registered for the One-Stop Shop.
  // In a country where it uses the EU-KOR: no VAT at all.
  const noVatAbroad = !isCreditMemo && consumerAbroad && euKorExempt(entity, buyerCountry, issueDate);
  const usesOss = !isCreditMemo && consumerAbroad && !noVatAbroad && ISO_DAY.test(issueDate);
  const ossQuery = useOssStatus(
    { date: issueDate, exceptInvoiceId: invoiceId, country: buyerCountry },
    { enabled: usesOss },
  );
  const oss = usesOss ? ossQuery.data : undefined;
  const ossPending = usesOss && ossQuery.isPending;
  const ossRates = oss?.rates ?? NO_RATES;

  // An invoice takes sales (and both) rates only.
  const taxRates = useMemo<TaxRateOption[]>(() => {
    const rates: TaxRateOption[] = [
      ...taxRatesFor(allRates ?? [], 'sales', usedRates?.map((line) => line.taxRateId)),
      ...barePercentageOptions(usedRates),
    ];
    return korActive ? rates.filter((rate) => Number(rate.rate) === 0) : rates;
  }, [allRates, usedRates, korActive]);
  const otherCountryRates = useMemo(() => [...ossRates, ...storedOssRates(usedRates, ossRates)], [ossRates, usedRates]);

  // New lines start with the workspace's default rate, except on US sales tax (the server works the tax out there)
  // and under the small-business scheme (no VAT). Under the One-Stop Shop: the usual rate of the customer's country.
  const ownDefaultRateId = useMemo(
    () => (salesTax || korActive || korPending || noVatAbroad ? null : defaultTaxRateId(allRates, 'sales')),
    [salesTax, korActive, korPending, noVatAbroad, allRates],
  );
  const defaultRateId = ossRates[0]?.id ?? ownDefaultRateId;

  // The scheme is on: a line's VAT comes off, as the server does when the invoice is saved.
  useEffect(() => {
    if (!korActive || !allRates) return;
    const charging = new Set(allRates.filter((rate) => Number(rate.rate) > 0).map((rate) => rate.id));
    lineRateIds().forEach((id, index) => {
      if (id && (charging.has(id) || barePercentage(id))) setLineRate(index, null);
    });
    // Off again (another date, or the scheme ended): the lines take the default rate once more.
    defaultRateApplied.current = false;
  }, [korActive, allRates, lineRateIds, setLineRate]);

  // A new invoice's untouched lines take the default rate once the rates have loaded.
  useEffect(() => {
    if (!isNew || !defaultRateId || defaultRateApplied.current) return;
    defaultRateApplied.current = true;
    lineRateIds().forEach((id, index) => {
      if (!id) setLineRate(index, defaultRateId);
    });
  }, [isNew, defaultRateId, lineRateIds, setLineRate]);

  // Another customer, or another date: a line's rate of a country that is no longer the customer's follows, and so does
  // a new invoice's line that still has the default rate.
  const lastDefault = useRef(defaultRateId);
  useEffect(() => {
    if (isCreditMemo || buyerCountry === undefined || ossPending || !allRates) return;
    const before = lastDefault.current;
    lastDefault.current = defaultRateId;
    lineRateIds().forEach((id, index) => {
      if (isOssRateId(id)) {
        // A stored line is only changed when it is another country's: a webshop order can have it for a customer we don't know as a consumer.
        const fits = ossRates.some((rate) => rate.id === id) || (!isNew && parseOssRateId(id)?.country === buyerCountry);
        if (fits) return;
        setLineRate(index, matchingOssRate(id, ossRates) ?? ownDefaultRateId);
      } else if (isNew && (id ?? null) === before && before !== defaultRateId) {
        setLineRate(index, defaultRateId);
      }
    });
  }, [isCreditMemo, buyerCountry, ossPending, allRates, isNew, defaultRateId, ownDefaultRateId, ossRates, lineRateIds, setLineRate]);

  return { taxRates, otherCountryRates, defaultRateId, kor, oss, noVatAbroad };
}
