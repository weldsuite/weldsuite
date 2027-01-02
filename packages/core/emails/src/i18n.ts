import { Fragment, createElement, type ReactNode } from 'react';
import { emails as en } from '@weldsuite/i18n/locales/en/emails';
import { emails as nl } from '@weldsuite/i18n/locales/nl/emails';
import { emails as es } from '@weldsuite/i18n/locales/es/emails';
import { emails as fr } from '@weldsuite/i18n/locales/fr/emails';
import { languages, localeConfig, resolveLanguage, type BaseLanguage } from '@weldsuite/i18n/locales/config';
// The other languages: the English with the translation memory applied, written by
// `pnpm i18n:translate write` (never edit by hand).
import be from './locales/be.json';
import bg from './locales/bg.json';
import bs from './locales/bs.json';
import ca from './locales/ca.json';
import cnr from './locales/cnr.json';
import cs from './locales/cs.json';
import da from './locales/da.json';
import de from './locales/de.json';
import el from './locales/el.json';
import et from './locales/et.json';
import fi from './locales/fi.json';
import ga from './locales/ga.json';
import hr from './locales/hr.json';
import hu from './locales/hu.json';
import isStrings from './locales/is.json';
import it from './locales/it.json';
import la from './locales/la.json';
import lb from './locales/lb.json';
import lt from './locales/lt.json';
import lv from './locales/lv.json';
import mk from './locales/mk.json';
import mt from './locales/mt.json';
import noStrings from './locales/no.json';
import pl from './locales/pl.json';
import pt from './locales/pt.json';
import rm from './locales/rm.json';
import ro from './locales/ro.json';
import ru from './locales/ru.json';
import se from './locales/se.json';
import sk from './locales/sk.json';
import sl from './locales/sl.json';
import sq from './locales/sq.json';
import sr from './locales/sr.json';
import sv from './locales/sv.json';
import tr from './locales/tr.json';
import uk from './locales/uk.json';

export type EmailStrings = typeof en;

/**
 * The languages system emails are written in: all forty WeldSuite speaks.
 * English, Dutch, Spanish and French are hand-kept modules
 * (`locales/<code>/emails.ts` in @weldsuite/i18n); the others are the English
 * with the translation memory applied (`./locales/<code>.json`). `intl` is
 * the BCP 47 tag dates are formatted with (`localeConfig`). `pnpm rust:emails`
 * exports every registered language for the Rust backend. The Rust side needs
 * no change: it reads the exported catalogs (and `server-format.ts` /
 * `server-email-format.ts` for number and date formats).
 */
const STRINGS = {
  en,
  nl: nl as EmailStrings,
  es: es as EmailStrings,
  fr: fr as EmailStrings,
  be,
  bg,
  bs,
  ca,
  cnr,
  cs,
  da,
  de,
  el,
  et,
  fi,
  ga,
  hr,
  hu,
  is: isStrings,
  it,
  la,
  lb,
  lt,
  lv,
  mk,
  mt,
  no: noStrings,
  pl,
  pt,
  rm,
  ro,
  ru,
  se,
  sk,
  sl,
  sq,
  sr,
  sv,
  tr,
  uk,
} satisfies Record<BaseLanguage, EmailStrings>;

export type EmailLocale = BaseLanguage;

export const EMAIL_REGISTRY = Object.fromEntries(
  (Object.keys(STRINGS) as EmailLocale[]).map((locale) => [
    locale,
    { strings: STRINGS[locale], intl: localeConfig[locale].intlLocale },
  ]),
) as Record<EmailLocale, { strings: EmailStrings; intl: string }>;

/** English first, then the other languages in `localeConfig` order. */
export const EMAIL_LOCALES = languages as readonly EmailLocale[];

/** The languages whose email text is kept by hand: the ones the rendered snapshots cover. */
export const HAND_KEPT_EMAIL_LOCALES: readonly EmailLocale[] = ['en', 'nl', 'es', 'fr'];

export function emailStrings(locale: EmailLocale): EmailStrings {
  return EMAIL_REGISTRY[locale].strings;
}

export function intlLocale(locale: EmailLocale): string {
  return EMAIL_REGISTRY[locale].intl;
}

/** The character the language puts before the decimals (`.`, `,`), as `Intl` knows it. */
export function decimalSeparator(locale: EmailLocale): string {
  return new Intl.NumberFormat(intlLocale(locale)).formatToParts(1.1).find((part) => part.type === 'decimal')?.value ?? '.';
}

/**
 * The locale to write to a recipient in, from the most specific preference that
 * is set: the recipient's own language, then the workspace's, then English.
 * A language WeldSuite does not speak falls through to the next candidate.
 */
export function resolveEmailLocale(
  ...candidates: Array<string | null | undefined>
): EmailLocale {
  for (const candidate of candidates) {
    const language = resolveLanguage(candidate);
    if (language) return language;
  }
  return 'en';
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** Fill `{name}` placeholders with plain values. Unknown placeholders stay as-is. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(PLACEHOLDER, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

/**
 * Fill `{name}` placeholders with React nodes, e.g. a bold organizer name inside
 * a translated sentence. Text around the placeholders stays plain text, so it is
 * escaped like any other React child.
 */
export function rich(template: string, values: Record<string, ReactNode>): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of template.matchAll(PLACEHOLDER)) {
    const key = match[1];
    if (key === undefined || !(key in values)) continue;
    if (match.index > last) parts.push(template.slice(last, match.index));
    parts.push(createElement(Fragment, { key: `${key}-${match.index}` }, values[key]));
    last = match.index + match[0].length;
  }
  if (last < template.length) parts.push(template.slice(last));
  return parts;
}
