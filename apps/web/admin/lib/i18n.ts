import { getLocale, getTranslations } from '@weldsuite/i18n';
import { isLocaleLoaded, localeConfig, type Language } from '@weldsuite/i18n/locales';
import type { PluralForm, PluralForms } from '@weldsuite/i18n/plural';

/** The console's copy (the `admin` namespace), in the active language. Call it at render, never at module load. */
export function adminCopy() {
  return getTranslations('admin');
}

export type AdminCopy = ReturnType<typeof adminCopy>;

/** The Domain Pricing page's copy (`host.adminPricing`), in the active language. Call it at render. */
export function adminPricingCopy() {
  return getTranslations('host').adminPricing;
}

export function fill(template: string, vars: Record<string, string | number>): string {
  return Object.entries(vars).reduce(
    (acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)),
    template,
  );
}

/**
 * The language the console's text is in: the user's language once its bundle
 * is loaded, English until then. Numbers, dates and plurals follow it, so they
 * always match the words around them (and the server render matches the
 * browser's, which has the same bundles).
 */
export function adminLocale(): Language {
  const locale = getLocale();
  return isLocaleLoaded(locale) ? locale : 'en';
}

/**
 * The Intl locale for numbers and dates. English keeps the console's British
 * format (day before month); any other language uses its own.
 */
export function adminIntlLocale(): string {
  const locale = adminLocale();
  return locale === 'en' ? 'en-GB' : localeConfig[locale].intlLocale;
}

/** A number in the console's language: 1234 → "1,234" (en) or "1.234" (nl). */
export function formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
  return value.toLocaleString(adminIntlLocale(), options);
}

/**
 * Counted text: picks the CLDR plural form of `count` in the console's
 * language and fills `{count}` (formatted) plus any other placeholders.
 */
export function pluralText(
  count: number,
  forms: PluralForms,
  vars: Record<string, string | number> = {},
): string {
  const category = new Intl.PluralRules(adminLocale()).select(count) as PluralForm;
  return fill(forms[category] ?? forms.other, { ...vars, count: formatNumber(count) });
}
