/**
 * The Domain Pricing page's input rules: margins, prices and TLDs as staff type
 * them, and the customer price the platform charges (WeldHost adds the margin
 * to the catalogue price the same way: `apply_markup` in
 * `rust/modules/host/src/domains.rs`).
 */

export type MarkupKind = 'none' | 'percent' | 'amount';

export type MarkupPatch = {
  markupAmount: number | null;
  markupPercent: string | null;
};

type Invalid = { ok: false; code: 'invalid' | 'out_of_range' };

/** A plain amount: digits, then at most two decimals after a point or a comma. */
const AMOUNT_RE = /^(\d+)(?:[.,](\d{1,2}))?$/;

/** An amount in cents, or why it isn't one; `max` in cents. */
function parseCents(raw: string, max: number): { ok: true; cents: number } | Invalid {
  const match = AMOUNT_RE.exec(raw.trim());
  if (!match) return { ok: false, code: 'invalid' };
  const whole = match[1]!.replace(/^0+(?=\d)/, '');
  if (whole.length > String(Math.floor(max / 100)).length) return { ok: false, code: 'out_of_range' };
  const cents = Number(whole) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  if (cents > max) return { ok: false, code: 'out_of_range' };
  return { ok: true, cents };
}

function centsText(cents: number): string {
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

/** `markup_percent` is numeric(5, 2). */
const PERCENT_MAX_HUNDREDTHS = 99_999;
/** `markup_amount` is an integer of cents. */
const AMOUNT_MAX_CENTS = 99_999_999;

export function parseMarkupInput(kind: string, rawValue: string): { ok: true; data: MarkupPatch } | Invalid {
  if (kind === 'none') {
    return { ok: true, data: { markupAmount: null, markupPercent: null } };
  }
  if (kind === 'percent') {
    const parsed = parseCents(rawValue, PERCENT_MAX_HUNDREDTHS);
    if (!parsed.ok) return parsed;
    return { ok: true, data: { markupAmount: null, markupPercent: centsText(parsed.cents) } };
  }
  if (kind === 'amount') {
    const parsed = parseCents(rawValue, AMOUNT_MAX_CENTS);
    if (!parsed.ok) return parsed;
    return { ok: true, data: { markupAmount: parsed.cents, markupPercent: null } };
  }
  return { ok: false, code: 'invalid' };
}

/**
 * What a customer pays for a catalogue price: a fixed margin wins over a
 * percentage, and a price with a margin is rounded up to a whole unit (euro).
 * Worked in cents, as `catalog_markup` does, so a float error such as
 * 1100.0000000000002 doesn't add a euro.
 */
export function customerPriceMajor(
  wholesaleMajor: string,
  markup: { markupAmount: number | null; markupPercent: string | null },
): string | null {
  const major = Number.parseFloat(wholesaleMajor);
  if (!Number.isFinite(major)) return null;
  const wholesaleCents = Math.round(major * 100);
  let sellCents: number | null = null;
  if (markup.markupAmount != null) {
    sellCents = wholesaleCents + markup.markupAmount;
  } else if (markup.markupPercent != null) {
    const pct = Number.parseFloat(markup.markupPercent);
    if (Number.isFinite(pct)) sellCents = Math.round(wholesaleCents * (1 + pct / 100));
  }
  const cents = sellCents == null ? wholesaleCents : Math.ceil(sellCents / 100) * 100;
  return (cents / 100).toFixed(2);
}

export function markupKindOf(row: { markupAmount: number | null; markupPercent: string | null }): MarkupKind {
  if (row.markupAmount != null) return 'amount';
  if (row.markupPercent != null) return 'percent';
  return 'none';
}

export function markupValueOf(row: { markupAmount: number | null; markupPercent: string | null }): string {
  if (row.markupAmount != null) return (row.markupAmount / 100).toFixed(2);
  if (row.markupPercent != null) return String(Number.parseFloat(row.markupPercent));
  return '';
}

/** `domain_pricing` prices are numeric(10, 2): eight digits before the point. */
const PRICE_MAX_CENTS = 9_999_999_999;

export function parsePriceMajor(raw: string): { ok: true; value: string } | Invalid {
  const parsed = parseCents(raw, PRICE_MAX_CENTS);
  if (!parsed.ok) return parsed;
  return { ok: true, value: centsText(parsed.cents) };
}

const TLD_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function parseTldInput(raw: string): { ok: true; tld: string } | { ok: false; code: 'invalid' } {
  const tld = raw.trim().replace(/^\./, '').toLowerCase();
  if (!tld || tld.length > 50 || !TLD_RE.test(tld)) return { ok: false, code: 'invalid' };
  return { ok: true, tld };
}
