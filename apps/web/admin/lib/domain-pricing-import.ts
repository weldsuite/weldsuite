/**
 * Importing Realtime Register's price list into the master `domain_pricing`
 * catalogue. The server reads the list with its registrar key
 * (`GET /internal/host/registrar-prices`, prices in cents); this module
 * decides what changes, and the console writes it.
 *
 * A TLD that is new to the catalogue is added, on sale at once, with the
 * list's registration, renewal and transfer prices (renewal and transfer fall
 * back to registration). A TLD already there gets the list's registration and
 * transfer prices; its renewal price and margin are staff's and stay, unless
 * the list is in another currency than the row, when renewal follows the list
 * too.
 */

/** WeldHost sells domains in euros (plan billing's currency, ADR HOST-009). */
export const CATALOGUE_CURRENCY = 'EUR';

/** One TLD on the registrar's price list, in cents. */
export interface RegistrarPrice {
  tld: string;
  currency: string;
  registration: number;
  renewal: number | null;
  transfer: number | null;
}

export interface RegistrarPriceList {
  currency: string;
  /** Realtime Register's test environment: its prices are not the real ones. */
  ote: boolean;
  prices: RegistrarPrice[];
}

function isCents(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isRegistrarPrice(value: unknown): value is RegistrarPrice {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.tld === 'string' &&
    typeof row.currency === 'string' &&
    isCents(row.registration) &&
    (row.renewal === null || isCents(row.renewal)) &&
    (row.transfer === null || isCents(row.transfer))
  );
}

/** The server's answer, checked before anything is written from it. */
export function isRegistrarPriceList(data: unknown): data is RegistrarPriceList {
  if (typeof data !== 'object' || data === null) return false;
  const list = data as Record<string, unknown>;
  return (
    typeof list.currency === 'string' &&
    typeof list.ote === 'boolean' &&
    Array.isArray(list.prices) &&
    list.prices.every(isRegistrarPrice)
  );
}

/** Marked popular when first imported. */
export const POPULAR_TLDS: ReadonlySet<string> = new Set(['com', 'net', 'org', 'nl', 'be', 'de', 'eu', 'io', 'app', 'ai']);

/** A catalogue row as far as the import compares it; prices as numeric(10, 2) text. */
export interface CatalogueRow {
  id: string;
  tld: string;
  registrationPrice: string;
  renewalPrice: string;
  transferPrice: string;
  currency: string;
}

export interface NewCatalogueRow {
  tld: string;
  registrationPrice: string;
  renewalPrice: string;
  transferPrice: string;
  currency: string;
  isPopular: boolean;
}

export interface CatalogueUpdate {
  id: string;
  tld: string;
  registrationPrice: string;
  transferPrice: string;
  currency: string;
  /** Only when the row's currency changes. */
  renewalPrice?: string;
}

export interface PriceImportPlan {
  insert: NewCatalogueRow[];
  update: CatalogueUpdate[];
  /** TLDs whose prices already match the list. */
  unchanged: number;
}

export function normalizeTld(tld: string): string {
  return tld.trim().replace(/^\./, '').toLowerCase();
}

/** 899 → "8.99", as numeric(10, 2) takes it. */
export function centsToPrice(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/** "8.99" → 899; numeric text from the database. */
function priceToCents(price: string): number {
  return Math.round(Number.parseFloat(price) * 100);
}

export function planPriceImport(list: readonly RegistrarPrice[], existing: readonly CatalogueRow[]): PriceImportPlan {
  const byTld = new Map(existing.map((row) => [normalizeTld(row.tld), row]));
  const seen = new Set<string>();
  const plan: PriceImportPlan = { insert: [], update: [], unchanged: 0 };

  for (const price of list) {
    const tld = normalizeTld(price.tld);
    if (!tld || price.registration <= 0 || seen.has(tld)) continue;
    seen.add(tld);
    const currency = price.currency.toUpperCase();
    const transfer = price.transfer ?? price.registration;
    const renewal = price.renewal ?? price.registration;
    const row = byTld.get(tld);

    if (!row) {
      plan.insert.push({
        tld,
        registrationPrice: centsToPrice(price.registration),
        renewalPrice: centsToPrice(renewal),
        transferPrice: centsToPrice(transfer),
        currency,
        isPopular: POPULAR_TLDS.has(tld),
      });
      continue;
    }

    const currencyChanges = row.currency.toUpperCase() !== currency;
    const changed =
      currencyChanges ||
      priceToCents(row.registrationPrice) !== price.registration ||
      priceToCents(row.transferPrice) !== transfer;
    if (!changed) {
      plan.unchanged += 1;
      continue;
    }
    plan.update.push({
      id: row.id,
      tld,
      registrationPrice: centsToPrice(price.registration),
      transferPrice: centsToPrice(transfer),
      currency,
      ...(currencyChanges ? { renewalPrice: centsToPrice(renewal) } : {}),
    });
  }

  return plan;
}
