import { Fragment, createElement, type ReactNode } from 'react';
import { emails as en } from '@weldsuite/i18n/locales/en/emails';
import { emails as nl } from '@weldsuite/i18n/locales/nl/emails';
import { emails as es } from '@weldsuite/i18n/locales/es/emails';
import { emails as fr } from '@weldsuite/i18n/locales/fr/emails';

export type EmailStrings = typeof en;

/**
 * The languages system emails are written in: one line per language, next to
 * its `locales/<code>/emails.ts` and the `@weldsuite/i18n/locales/<code>/emails`
 * export. `intl` is the BCP 47 tag dates are formatted with. `pnpm rust:emails`
 * exports every registered language for the Rust backend, and fails when a
 * `locales/*\/emails.ts` exists that is not registered here. The Rust side
 * needs no change: it reads the exported catalogs (and `server-format.ts` /
 * `server-email-format.ts` for number and date formats).
 */
export const EMAIL_REGISTRY = {
  en: { strings: en, intl: 'en-US' },
  nl: { strings: nl as EmailStrings, intl: 'nl-NL' },
  es: { strings: es as EmailStrings, intl: 'es-ES' },
  fr: { strings: fr as EmailStrings, intl: 'fr-FR' },
} as const satisfies Record<string, { strings: EmailStrings; intl: string }>;

export type EmailLocale = keyof typeof EMAIL_REGISTRY;

export const EMAIL_LOCALES = Object.keys(EMAIL_REGISTRY) as readonly EmailLocale[];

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
 * Unsupported languages (de, pt, …) fall through to the next candidate.
 */
export function resolveEmailLocale(
  ...candidates: Array<string | null | undefined>
): EmailLocale {
  for (const candidate of candidates) {
    const base = candidate?.trim().toLowerCase().split(/[-_]/)[0];
    if (base && (EMAIL_LOCALES as readonly string[]).includes(base)) return base as EmailLocale;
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
