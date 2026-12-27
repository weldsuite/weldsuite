/**
 * The Dutch small-business scheme (KOR) as an entity stores it, and the
 * statements a Dutch invoice prints. Mirrors the server
 * (`books-domain/src/kor.rs`, `compliance.rs`), so the PDF made in the
 * browser says what the e-mailed one says.
 */
import {
  NL_NOTICE_ICL,
  NL_NOTICE_KOR,
  NL_NOTICE_REVERSE_CHARGE_DOMESTIC,
  NL_NOTICE_REVERSE_CHARGE_EU,
} from '@weldsuite/books-domain/jurisdictions/nl';
import type { InvoiceWithTax } from '@/lib/api/domains/weldbooks-sales-tax-preview';

/** `jurisdictionSettings.kor`: `endDate` is the first day VAT is charged again. */
export interface KorSettings {
  enabled?: boolean;
  startDate?: string | null;
  endDate?: string | null;
  turnoverLimit?: number | null;
}

/** Whether no VAT is charged on `day` (`YYYY-MM-DD`). */
export function korActiveOn(kor: KorSettings | null | undefined, day: string): boolean {
  if (!kor?.enabled) return false;
  return (!kor.startDate || kor.startDate <= day) && (!kor.endDate || day < kor.endDate);
}

/**
 * The scheme switched on or off today. Off keeps the start date, so invoices
 * and purchases from before today stay without VAT.
 */
export function switchedKor(kor: KorSettings | null | undefined, on: boolean, today: string): KorSettings {
  if (on) return { ...kor, enabled: true, startDate: today, endDate: null };
  // It never started: there is no period to keep.
  if (kor?.startDate && kor.startDate >= today) return { ...kor, enabled: false, endDate: null };
  return { ...kor, enabled: true, endDate: today };
}

interface NlInvoiceEntity {
  jurisdictionCode?: string | null;
  jurisdictionSettings?: Record<string, unknown> | null;
}

/** The statements to print on an invoice of a Dutch entity (legal wording, so not translated). */
export function nlComplianceNotices(
  entity: NlInvoiceEntity | null | undefined,
  invoice: Pick<InvoiceWithTax, 'issueDate' | 'taxTotal' | 'taxBreakdown'>,
): string[] {
  if (entity?.jurisdictionCode?.toUpperCase() !== 'NL') return [];
  const has = (category: string) => Boolean(invoice.taxBreakdown?.some((row) => row.taxCategoryCode === category));
  const notices: string[] = [];
  const day = String(invoice.issueDate ?? '').slice(0, 10);
  // Another EU country's VAT (One-Stop Shop) is not the company's own, so the scheme says nothing about it.
  const rows = invoice.taxBreakdown ?? [];
  const otherVat = rows.filter((row) => row.taxCategoryCode === 'oss');
  const ownVat = Number(invoice.taxTotal ?? 0) - otherVat.reduce((sum, row) => sum + Number(row.taxAmount), 0);
  const onlyOtherVat = rows.length > 0 && otherVat.length === rows.length;
  // A credit note for an invoice from before the scheme keeps its VAT.
  const kor = entity.jurisdictionSettings?.kor as KorSettings | undefined;
  if (korActiveOn(kor, day) && Math.abs(ownVat) < 0.005 && !onlyOtherVat) {
    notices.push(NL_NOTICE_KOR);
  }
  if (has('eu_b2b_goods')) notices.push(NL_NOTICE_ICL);
  if (has('eu_b2b_service')) notices.push(NL_NOTICE_REVERSE_CHARGE_EU);
  else if (has('reverse_charge')) notices.push(NL_NOTICE_REVERSE_CHARGE_DOMESTIC);
  return notices;
}
