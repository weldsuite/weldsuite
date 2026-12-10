/**
 * Every text the widget shows, in the visitor's language (browser setting):
 * the first of the visitor's languages that WeldSuite speaks, English
 * otherwise. English, Dutch, Spanish and French are hand-kept modules
 * (src/locales/<lang>.ts); the other languages are src/locales/<lang>.json,
 * written from the translation memory by `pnpm i18n:translate write`, as is
 * the list of languages and their Intl tags (languages.json). Only the
 * visitor's language is downloaded: `loadLanguage` runs before the widget
 * renders (main.tsx), and `t`, `widgetLocale()` and `intlLocale()` give it
 * from then on.
 *
 * The widget keeps its own strings rather than loading @weldsuite/i18n: it is
 * embedded on customers' sites, and the shared bundle would multiply its size.
 * Dutch uses the informal "je" and Spanish "tú"; French uses "vous".
 */

import { en, type PluralForms, type WidgetStrings } from '../locales/en';
import languages from './languages.json';

export type { PluralForms, WidgetStrings };

export type WidgetLocale = keyof typeof languages;

const DEFAULT_LOCALE: WidgetLocale = 'en';

/** Tags whose language WeldSuite speaks under another code: Norwegian Bokmål and Nynorsk, Serbo-Croatian, Moldovan. */
const ALIASES: Record<string, WidgetLocale> = { nb: 'no', nn: 'no', sh: 'sr', mo: 'ro' };

const HAND_KEPT: Partial<Record<WidgetLocale, () => Promise<WidgetStrings>>> = {
  nl: () => import('../locales/nl').then((m) => m.nl),
  es: () => import('../locales/es').then((m) => m.es),
  fr: () => import('../locales/fr').then((m) => m.fr),
};

const MEMORY = import.meta.glob<WidgetStrings>('../locales/*.json', { import: 'default' });

function isWidgetLocale(value: string): value is WidgetLocale {
  return Object.prototype.hasOwnProperty.call(languages, value);
}

/** The language of one tag (`nl-BE` is `nl`, `nb-NO` is `no`), when WeldSuite speaks it. */
function languageOf(tag: string): WidgetLocale | undefined {
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  const code = ALIASES[primary] ?? primary;
  return isWidgetLocale(code) ? code : undefined;
}

/** The first of the visitor's languages WeldSuite speaks, else English. */
export function detectLocale(visitorLanguages: readonly string[] = globalThis.navigator?.languages ?? []): WidgetLocale {
  for (const tag of visitorLanguages) {
    const code = languageOf(tag);
    if (code) return code;
  }
  return DEFAULT_LOCALE;
}

/** A language's strings: the hand-kept module, or the file the translation memory wrote. */
export async function stringsFor(code: WidgetLocale): Promise<WidgetStrings> {
  if (code === 'en') return en;
  const handKept = HAND_KEPT[code];
  if (handKept) return handKept();
  const file = MEMORY[`../locales/${code}.json`];
  return file ? file() : en;
}

const current: { locale: WidgetLocale; intlLocale: string } = { locale: DEFAULT_LOCALE, intlLocale: languages[DEFAULT_LOCALE] };

/** The visitor's language code (`de`). */
export function widgetLocale(): WidgetLocale {
  return current.locale;
}

/** The BCP 47 tag dates, numbers and plurals are written with (`de-DE`; Latin formats like Italian). */
export function intlLocale(): string {
  return current.intlLocale;
}

/** The widget's text. One object, whose texts `loadLanguage` replaces with the visitor's language. */
export const t: WidgetStrings = { ...en };

let pluralRules = new Intl.PluralRules(current.intlLocale);
let relativeTime = new Intl.RelativeTimeFormat(current.intlLocale, { style: 'narrow', numeric: 'auto' });

/**
 * Switches the widget to the visitor's language, downloading its strings.
 * English stays if the download fails (a network error must not keep the
 * widget from opening).
 */
export async function loadLanguage(visitorLanguages?: readonly string[]): Promise<void> {
  const code = detectLocale(visitorLanguages);
  let strings: WidgetStrings;
  try {
    strings = await stringsFor(code);
  } catch {
    return;
  }
  current.locale = code;
  current.intlLocale = languages[code];
  Object.assign(t, strings);
  pluralRules = new Intl.PluralRules(current.intlLocale);
  relativeTime = new Intl.RelativeTimeFormat(current.intlLocale, { style: 'narrow', numeric: 'auto' });
}

/**
 * The language to ask articles in: the browser's first language as a primary
 * tag (`de` for `de-AT`). Wider than the widget's own languages, since a team
 * may have written an article in any language.
 */
export function detectArticleLocale(visitorLanguages: readonly string[] = globalThis.navigator?.languages ?? []): string {
  const primary = visitorLanguages[0]?.toLowerCase().split('-')[0] ?? '';
  return /^[a-z]{2,3}$/.test(primary) ? primary : current.locale;
}

export const articleLocale: string = detectArticleLocale();

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, key: string) => (key in values ? String(values[key]) : match));
}

/** The form for `count` in the widget's language (`few`, `many`, ... where it has them), with `{count}` filled in. */
export function plural(forms: PluralForms, count: number): string {
  return fill(forms[pluralRules.select(count)] ?? forms.other, { count });
}

/**
 * How long ago a message was sent: "Just now", then "2m ago", "3h ago",
 * "yesterday", "4d ago" (in Dutch "2 min. geleden", "gisteren", …), and from a
 * week on the date, "17 Nov".
 */
export function sentAgoText(iso: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return t.thread.justNow;
  if (minutes < 60) return relativeTime.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relativeTime.format(-hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days < 7) return relativeTime.format(-days, 'day');
  return new Intl.DateTimeFormat(current.intlLocale, { day: 'numeric', month: 'short' }).format(new Date(iso));
}

/** "Back at 09:00" today, otherwise "Back Monday at 09:00", in the visitor's own timezone. */
export function backAtText(nextOpenAt: string, now: Date = new Date()): string {
  const at = new Date(nextOpenAt);
  const time = new Intl.DateTimeFormat(current.intlLocale, { hour: '2-digit', minute: '2-digit' }).format(at);
  if (at.toDateString() === now.toDateString()) return fill(t.away.backAt, { time });
  const day = new Intl.DateTimeFormat(current.intlLocale, { weekday: 'long' }).format(at);
  return fill(t.away.backOn, { day, time });
}
