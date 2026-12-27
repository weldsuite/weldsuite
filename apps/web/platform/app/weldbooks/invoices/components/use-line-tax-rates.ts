import { useEffect, useMemo, useRef } from 'react';
import { useAccountingTaxRates } from '@/hooks/queries/use-accounting-queries';
import { useKorStatus } from '@/hooks/queries/use-weldbooks-sales-queries';
import { defaultTaxRateId, taxRatesFor } from '@/lib/weldbooks/tax-rate-options';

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
  /** Rates the document already uses: they stay in the list. */
  usedRateIds?: (string | null | undefined)[];
  /** The rate on each line now, and how to change it. */
  lineRateIds: () => (string | null | undefined)[];
  setLineRate: (index: number, taxRateId: string | null) => void;
}

/** The VAT rates a sales invoice's lines choose from, the one a new line starts with, and the KOR's state. */
export function useLineTaxRates(args: Readonly<LineTaxRatesArgs>) {
  const { isNew, invoiceId, issueDate, smallBusinessScheme, salesTax, usedRateIds, lineRateIds, setLineRate } = args;
  const { data: taxRatesData } = useAccountingTaxRates();
  const allRates = taxRatesData?.data;
  const defaultRateApplied = useRef(false);

  // The scheme on the invoice's date: no VAT rate to choose, and the turnover against the limit.
  const usesKor = smallBusinessScheme && /^\d{4}-\d{2}-\d{2}$/.test(issueDate);
  const korQuery = useKorStatus({ date: issueDate, exceptInvoiceId: invoiceId }, { enabled: usesKor });
  const kor = usesKor ? korQuery.data : undefined;
  const korActive = Boolean(kor?.active);
  const korPending = usesKor && korQuery.isPending;

  // An invoice takes sales (and both) rates only.
  const taxRates = useMemo(() => {
    const rates = taxRatesFor(allRates ?? [], 'sales', usedRateIds);
    return korActive ? rates.filter((rate) => Number(rate.rate) === 0) : rates;
  }, [allRates, usedRateIds, korActive]);

  // New lines start with the workspace's default rate, except on US sales tax (the server works the tax out there)
  // and under the small-business scheme (no VAT).
  const defaultRateId = useMemo(
    () => (salesTax || korActive || korPending ? null : defaultTaxRateId(allRates, 'sales')),
    [salesTax, korActive, korPending, allRates],
  );

  // The scheme is on: a line's VAT comes off, as the server does when the invoice is saved.
  useEffect(() => {
    if (!korActive || !allRates) return;
    const charging = new Set(allRates.filter((rate) => Number(rate.rate) > 0).map((rate) => rate.id));
    lineRateIds().forEach((id, index) => {
      if (id && charging.has(id)) setLineRate(index, null);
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

  return { taxRates, defaultRateId, kor };
}
