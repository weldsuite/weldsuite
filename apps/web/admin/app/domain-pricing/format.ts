import type { DomainPricingRow } from '@/lib/domain-pricing-data';
import { adminIntlLocale, fill, formatNumber } from '@/lib/i18n';

/** An amount in major units (`"12.50"`) as money in the console's language. */
export function formatMoney(amount: string, currency: string): string {
  const n = Number.parseFloat(amount);
  if (!Number.isFinite(n)) return amount;
  try {
    return n.toLocaleString(adminIntlLocale(), { style: 'currency', currency, minimumFractionDigits: 2 });
  } catch {
    return `${amount} ${currency}`;
  }
}

/** A row's margin: `+€2.00`, `+20%` or a dash. */
export function markupLabel(row: Pick<DomainPricingRow, 'markupAmount' | 'markupPercent' | 'currency'>): string {
  if (row.markupAmount != null) return `+${formatMoney((row.markupAmount / 100).toFixed(2), row.currency)}`;
  if (row.markupPercent != null) return `+${formatNumber(Number.parseFloat(row.markupPercent))}%`;
  return '—';
}

/** What an import did, for its toast. */
export function importSummary(
  { inserted, updated, fetched }: { inserted: number; updated: number; fetched: number },
  copy: { backfillSuccess: string; backfillAlreadyComplete: string },
): string {
  return inserted || updated
    ? fill(copy.backfillSuccess, { inserted, updated, fetched })
    : fill(copy.backfillAlreadyComplete, { fetched });
}

/** A TLD without its leading dot. */
export function bareTld(tld: string): string {
  return tld.replace(/^\./, '');
}

/** Amounts are typed as text: `type="number"` refuses a decimal comma in some browsers. */
export const AMOUNT_INPUT = { type: 'text', inputMode: 'decimal', autoComplete: 'off' } as const;
/** A TLD is an identifier, not prose. */
export const TLD_INPUT = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'none',
  spellCheck: false,
} as const;
