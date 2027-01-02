/**
 * Locale-aware date helpers for the platform.
 *
 * The UI language (`useI18n().language`) picks both the date-fns `Locale`
 * (for `format(date, pattern, { locale })`) and the BCP 47 tag for `Intl`
 * formatters, so dates follow the language chosen in Settings > Appearance
 * instead of always rendering in US English.
 */
import { useCallback, useMemo } from 'react';
import { format as dateFnsFormat, formatDistanceToNow as dateFnsFormatDistanceToNow, type Locale } from 'date-fns';
import { getLocale } from '@weldsuite/i18n';
import { enUS } from 'date-fns/locale/en-US';
import { es } from 'date-fns/locale/es';
import { fr } from 'date-fns/locale/fr';
import { nl } from 'date-fns/locale/nl';
import { nlBE } from 'date-fns/locale/nl-BE';
import { ptBR } from 'date-fns/locale/pt-BR';
import { localeConfig, registerLocaleDependency, type Language } from '@/lib/i18n/locales';
import { useI18n } from '@/lib/i18n/provider';
import { uses24HourClock, useUses24HourClock } from '@/lib/i18n/clock';

type MonthWidth = 'narrow' | 'abbreviated' | 'wide';

/** The `Intl` style of each date-fns width. */
const NAME_STYLES = { wide: 'long', narrow: 'narrow', abbreviated: 'short' } as const satisfies Record<MonthWidth, 'long' | 'narrow' | 'short'>;

/**
 * A date-fns locale for a language date-fns has none for (Irish, Romansh):
 * month and day names and relative times come from `Intl`, the rest from the
 * base locale.
 */
function intlDateFnsLocale(code: string, intlTag: string, base: Locale): Locale {
  const names = (options: Intl.DateTimeFormatOptions, width: MonthWidth = 'abbreviated') => {
    const style = NAME_STYLES[width];
    return new Intl.DateTimeFormat(intlTag, { ...options, ...(options.month ? { month: style } : { weekday: style }) });
  };
  const units: Record<string, Intl.RelativeTimeFormatUnit> = {
    Seconds: 'second', Minutes: 'minute', Hours: 'hour', Days: 'day', Weeks: 'week', Months: 'month', Years: 'year',
  };
  return {
    ...base,
    code,
    localize: {
      ...base.localize,
      month: (value: number, options?: { width?: MonthWidth }) => names({ month: 'short' }, options?.width).format(new Date(2000, value, 1)),
      // date-fns counts the days from Sunday (0); 2000-01-02 was a Sunday.
      day: (value: number, options?: { width?: MonthWidth }) => names({}, options?.width).format(new Date(2000, 0, 2 + value)),
    } as unknown as Locale['localize'],
    formatDistance: (token: string, count: number, options?: { addSuffix?: boolean; comparison?: number }) => {
      const unitKey = Object.keys(units).find((key) => token.endsWith(key));
      const unit = unitKey ? units[unitKey] : 'minute';
      const amount = token === 'halfAMinute' ? 30 : count;
      const effectiveUnit = token === 'halfAMinute' ? 'second' : (unit as Intl.RelativeTimeFormatUnit);
      if (options?.addSuffix) {
        return new Intl.RelativeTimeFormat(intlTag, { numeric: 'auto' }).format((options.comparison ?? 0) > 0 ? amount : -amount, effectiveUnit);
      }
      return new Intl.NumberFormat(intlTag, { style: 'unit', unit: effectiveUnit, unitDisplay: 'long' }).format(amount);
    },
  } as Locale;
}

/**
 * The date-fns locale of each language. English, Dutch, French, Spanish and
 * Portuguese are in the bundle; the others load with the language
 * (`registerLocaleDependency`), so the app does not carry 30 date locales a
 * user never picks. Until one has loaded, dates read in English.
 */
const DATE_FNS_LOADERS: Partial<Record<Language, () => Promise<Locale>>> = {
  sq: () => import('date-fns/locale/sq').then((m) => m.sq),
  be: () => import('date-fns/locale/be').then((m) => m.be),
  bs: () => import('date-fns/locale/bs').then((m) => m.bs),
  bg: () => import('date-fns/locale/bg').then((m) => m.bg),
  ca: () => import('date-fns/locale/ca').then((m) => m.ca),
  hr: () => import('date-fns/locale/hr').then((m) => m.hr),
  cs: () => import('date-fns/locale/cs').then((m) => m.cs),
  da: () => import('date-fns/locale/da').then((m) => m.da),
  et: () => import('date-fns/locale/et').then((m) => m.et),
  fi: () => import('date-fns/locale/fi').then((m) => m.fi),
  de: () => import('date-fns/locale/de').then((m) => m.de),
  el: () => import('date-fns/locale/el').then((m) => m.el),
  hu: () => import('date-fns/locale/hu').then((m) => m.hu),
  is: () => import('date-fns/locale/is').then((m) => m.is),
  it: () => import('date-fns/locale/it').then((m) => m.it),
  // ICU, and so date-fns, has no Latin: Italian names stand in.
  la: () => import('date-fns/locale/it').then((m) => m.it),
  lv: () => import('date-fns/locale/lv').then((m) => m.lv),
  lt: () => import('date-fns/locale/lt').then((m) => m.lt),
  lb: () => import('date-fns/locale/lb').then((m) => m.lb),
  mk: () => import('date-fns/locale/mk').then((m) => m.mk),
  mt: () => import('date-fns/locale/mt').then((m) => m.mt),
  // Montenegrin is written in Latin, like Serbian Latin.
  cnr: () => import('date-fns/locale/sr-Latn').then((m) => m.srLatn),
  no: () => import('date-fns/locale/nb').then((m) => m.nb),
  pl: () => import('date-fns/locale/pl').then((m) => m.pl),
  ro: () => import('date-fns/locale/ro').then((m) => m.ro),
  ru: () => import('date-fns/locale/ru').then((m) => m.ru),
  se: () => import('date-fns/locale/se').then((m) => m.se),
  sr: () => import('date-fns/locale/sr').then((m) => m.sr),
  sk: () => import('date-fns/locale/sk').then((m) => m.sk),
  sl: () => import('date-fns/locale/sl').then((m) => m.sl),
  sv: () => import('date-fns/locale/sv').then((m) => m.sv),
  tr: () => import('date-fns/locale/tr').then((m) => m.tr),
  uk: () => import('date-fns/locale/uk').then((m) => m.uk),
  ga: () => Promise.resolve(intlDateFnsLocale('ga', localeConfig.ga.intlLocale, enUS)),
  rm: () => Promise.resolve(intlDateFnsLocale('rm', localeConfig.rm.intlLocale, enUS)),
};

const loadedDateFnsLocales: Partial<Record<Language, Locale>> = { en: enUS, nl, 'nl-BE': nlBE, fr, es, pt: ptBR };

/** Loads the date-fns locale of a language (a no-op for one already in memory). */
export async function loadDateFnsLocale(language: Language): Promise<void> {
  if (loadedDateFnsLocales[language]) return;
  const load = DATE_FNS_LOADERS[language];
  if (load) loadedDateFnsLocales[language] = await load();
}

// `loadLocale` waits for it, so a language switch re-renders once, words and dates together.
registerLocaleDependency(loadDateFnsLocale);

/** Each locale with its time patterns (`p`, `pp`, `PPp`) on a 24-hour clock. */
const twentyFourHourLocales = new WeakMap<Locale, Locale>();

function on24HourClock(locale: Locale): Locale {
  let adapted = twentyFourHourLocales.get(locale);
  if (!adapted) {
    adapted = {
      ...locale,
      formatLong: {
        ...locale.formatLong,
        time: ({ width }: { width?: string } = {}) => (width === 'short' ? 'HH:mm' : 'HH:mm:ss'),
      } as Locale['formatLong'],
    };
    twentyFourHourLocales.set(locale, adapted);
  }
  return adapted;
}

/** The date-fns locale of a language, on the clock the user chose. */
export function getDateFnsLocale(language: Language): Locale {
  const locale = loadedDateFnsLocales[language] ?? enUS;
  return uses24HourClock() ? on24HourClock(locale) : locale;
}

/** The `Intl` tag of a language; with a 24-hour preference it asks for that clock (`-u-hc-h23`). */
export function getIntlLocale(language: Language): string {
  const tag = localeConfig[language]?.intlLocale ?? 'en-US';
  return uses24HourClock() ? `${tag}-u-hc-h23` : tag;
}

/** Whether a language writes the time of day on a 12-hour clock ("2:30 PM"). */
export function usesTwelveHourClock(language: Language): boolean {
  const { hourCycle } = new Intl.DateTimeFormat(getIntlLocale(language), { hour: 'numeric' }).resolvedOptions();
  return hourCycle === 'h11' || hourCycle === 'h12';
}

/** `EEE, MMM d, yyyy` and its shorter and longer forms, with an optional time after it. */
const DAY_IN_WORDS = /^(?:(EEE|EEEE), )?(MMM|MMMM) dd?(, yyyy)?((?:,? | · )(?:HH:mm|h:mm a))?$/;

/**
 * date-fns `format`, with the parts of a date in words in the order the
 * language writes them: `EEE, MMM d` is "Mon, Dec 28" in English and
 * "ma 28 dec" in Dutch, where date-fns would keep the American order.
 */
function formatInLanguage(date: Date | number, asked: string, language: Language, locale: Locale): string {
  const pattern = uses24HourClock() ? asked.replace('h:mm a', 'HH:mm') : asked;
  const inWords = language === 'en' ? null : DAY_IN_WORDS.exec(pattern);
  if (!inWords) return dateFnsFormat(date, pattern, { locale });
  const [, weekday, month, year, time] = inWords;
  const day = new Intl.DateTimeFormat(getIntlLocale(language), {
    ...(weekday ? { weekday: weekday === 'EEEE' ? 'long' : 'short' } : {}),
    month: month === 'MMMM' ? 'long' : 'short',
    day: 'numeric',
    ...(year ? { year: 'numeric' } : {}),
  }).format(date);
  if (!time) return day;
  const clock = usesTwelveHourClock(language) ? time : time.replace('h:mm a', 'HH:mm');
  return `${day}${dateFnsFormat(date, clock, { locale })}`;
}

/**
 * date-fns `format` in the current UI language, for code that is not a hook
 * (module helpers, callbacks). Reads the stored locale on every call, so it
 * follows a language switch on the next render. Prefer `useDateLocale()` in
 * components; use numeric patterns (`yyyy-MM-dd`, `HH:mm`) for machine values.
 */
export function formatLocalized(date: Date | number, pattern: string): string {
  const language = getLocale();
  return formatInLanguage(date, pattern, language, getDateFnsLocale(language));
}

/** The days from `start` to `end`, written once where they share it: "Dec 21 – 27, 2026" / "21–27 dec 2026". */
export function formatDayRangeNow(start: Date, end: Date, options: { year?: boolean } = {}): string {
  return new Intl.DateTimeFormat(getIntlLocale(getLocale()), {
    month: 'short',
    day: 'numeric',
    ...(options.year === false ? {} : { year: 'numeric' }),
  }).formatRange(start, end);
}

/** date-fns `formatDistanceToNow` in the current UI language (see {@link formatLocalized}). */
export function formatDistanceToNowLocalized(date: Date | number, options?: { addSuffix?: boolean }): string {
  return dateFnsFormatDistanceToNow(date, { ...options, locale: getDateFnsLocale(getLocale()) });
}

type DateInput = Date | string | number | null | undefined;

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "Oct 12" / "12 okt" */
export function formatShortDate(value: DateInput, language: Language): string {
  const date = toDate(value);
  if (!date) return '';
  return new Intl.DateTimeFormat(getIntlLocale(language), { month: 'short', day: 'numeric' }).format(date);
}

/** "Oct 12, 2026" / "12 okt 2026" */
export function formatMediumDate(value: DateInput, language: Language): string {
  const date = toDate(value);
  if (!date) return '';
  return new Intl.DateTimeFormat(getIntlLocale(language), {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/** "Fri, Oct 9, 2026" / "vr 9 okt 2026" */
export function formatWeekdayDate(value: DateInput, language: Language): string {
  const date = toDate(value);
  if (!date) return '';
  return new Intl.DateTimeFormat(getIntlLocale(language), {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

/** "Oct 2026" / "okt 2026" */
export function formatMonthYear(value: DateInput, language: Language): string {
  const date = toDate(value);
  if (!date) return '';
  return new Intl.DateTimeFormat(getIntlLocale(language), { month: 'short', year: 'numeric' }).format(date);
}

/**
 * Hook bundling the locale-aware date formatters for the current UI language.
 * The returned helpers are stable until the language changes.
 */
export function useDateLocale() {
  const { language } = useI18n();
  const clock = useUses24HourClock();
  // A lookup, not memoised: the locale may finish loading while `language` stays the same.
  const dateFnsLocale = getDateFnsLocale(language);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `getIntlLocale` reads the clock
  const intlLocale = useMemo(() => getIntlLocale(language), [language, clock]);

  const formatShort = useCallback((value: DateInput) => formatShortDate(value, language), [language]);
  const formatMedium = useCallback((value: DateInput) => formatMediumDate(value, language), [language]);
  const formatWeekday = useCallback((value: DateInput) => formatWeekdayDate(value, language), [language]);
  const formatMonthYearLabel = useCallback((value: DateInput) => formatMonthYear(value, language), [language]);
  /** date-fns `format` with the current locale applied. */
  const formatPattern = useCallback(
    (value: Date | number, pattern: string) => formatInLanguage(value, pattern, language, dateFnsLocale),
    [language, dateFnsLocale],
  );

  return {
    language,
    dateFnsLocale,
    intlLocale,
    formatShort,
    formatMedium,
    formatWeekday,
    formatMonthYear: formatMonthYearLabel,
    formatPattern,
  };
}

/** {@link formatMediumDate} in the current UI language, for code that is not a hook. */
export function formatMediumDateNow(value: DateInput): string {
  return formatMediumDate(value, getLocale());
}

/** {@link formatShortDate} in the current UI language, for code that is not a hook. */
export function formatShortDateNow(value: DateInput): string {
  return formatShortDate(value, getLocale());
}

/** {@link formatMonthYear} in the current UI language, for code that is not a hook. */
export function formatMonthYearNow(value: DateInput): string {
  return formatMonthYear(value, getLocale());
}
