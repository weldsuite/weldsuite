import type { TaxRate } from '@/lib/api/domains/weldbooks';

/**
 * A new rate is reported like one the entity already has: the VAT return reads the box from the rate's
 * category and jurisdiction metadata, so a rate without them would be left off the return.
 */
export function treatmentKey(rate: TaxRate): string {
  return JSON.stringify([rate.taxCategoryCode, rate.type, rate.jurisdictionMetadata]);
}

/** One rate per distinct treatment, in the order of the list; active rates are preferred as the example. */
export function treatmentsOf(rates: readonly TaxRate[]): TaxRate[] {
  const byKey = new Map<string, TaxRate>();
  for (const rate of rates) {
    const key = treatmentKey(rate);
    const current = byKey.get(key);
    if (!current || (current.isActive === false && rate.isActive !== false)) byKey.set(key, rate);
  }
  return [...byKey.values()];
}

/** Indian slabs and Brazilian profiles carry their percentages in the metadata: the rate follows them. */
export function hasBuiltInPercentage(rate: TaxRate | undefined): boolean {
  const metadata = rate?.jurisdictionMetadata;
  return Boolean(metadata && ('components' in metadata || 'br' in metadata));
}

/** A percentage as typed ("21", "8,875"): 0 to 100 with at most four decimals. Null when it isn't one. */
export function parsePercentage(value: string): number | null {
  const text = value.trim().replace(',', '.');
  if (!/^\d{1,3}(\.\d{1,4})?$/.test(text)) return null;
  const number = Number(text);
  return number <= 100 ? number : null;
}
