/**
 * The detail line of a Cmd/Ctrl+K record result. The API sends the human part
 * (`subtitle`) and the raw state (`status`, `kind`, `amount`, `currency`) as
 * separate fields; the palette words the state in the member's language and
 * formats money in their locale, so an enum like `in_progress` never reaches
 * the screen.
 */

import { getLocale } from '@weldsuite/i18n';
import { localeConfig } from '@weldsuite/i18n/locales';
import type { SearchResultItem } from '@weldsuite/app-api-client/schemas/search';

/** The state labels of any locale (each locale types its strings as literals). */
export type PaletteStateCopy = {
  sweep: { shared: { commandPalette: { states: Readonly<Partial<Record<string, string>>> } } };
};

/** `in_progress` -> `In progress`: the fallback for a state without a translation. */
export function humanizeState(value: string): string {
  const words = value.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The translated label of a status or kind, else its humanized value. */
export function stateLabel(t: PaletteStateCopy, value: string): string {
  return t.sweep.shared.commandPalette.states[value] ?? humanizeState(value);
}

/** BCP 47 tag of the UI language. */
export function paletteIntlLocale(): string {
  return localeConfig[getLocale()]?.intlLocale ?? 'en-US';
}

/** An amount the API sends as a decimal string, as money when it has a currency. */
export function formatPaletteAmount(amount: string, currency: string | null | undefined, locale: string): string {
  const value = Number(amount);
  if (!Number.isFinite(value)) return amount;
  try {
    return currency
      ? new Intl.NumberFormat(locale, { style: 'currency', currency }).format(value)
      : new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);
  } catch {
    return amount;
  }
}

/** The parts of a result's detail line: its text, kind, status and amount, each worded for the member. */
export function paletteItemDetail(
  item: Pick<SearchResultItem, 'subtitle' | 'status' | 'kind' | 'amount' | 'currency'>,
  t: PaletteStateCopy,
  locale: string,
): string | undefined {
  const parts = [
    item.subtitle,
    item.kind ? stateLabel(t, item.kind) : null,
    item.status ? stateLabel(t, item.status) : null,
    item.amount ? formatPaletteAmount(item.amount, item.currency, locale) : null,
  ].filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(' · ') : undefined;
}
