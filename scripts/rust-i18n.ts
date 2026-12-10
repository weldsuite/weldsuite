/**
 * Export the text the Rust backend writes in the user's language
 * (`weldsuite-i18n`, `rust/crates/i18n`) from the TypeScript locale modules.
 *
 *   pnpm rust:i18n           write the files
 *   pnpm rust:i18n --check   exit 1 when a file is stale, a translation is
 *                            missing or a message is not listed (CI, Lint)
 *
 * Three kinds of text, each a module a language adds next to its other
 * translations in `packages/core/i18n/src/locales/<locale>/`. None of them is
 * registered in `locales/<locale>/index.ts`, so none ships to a browser:
 *
 * - `server-<area>.ts` exports `serverStrings`: the labels, formats and
 *   sentences of documents, notifications and exports the server writes
 *   (statements, report titles, billing lines, number and date formats).
 *   `rust/catalogs/i18n/strings.<locale>.json` is the flattened result
 *   (`<area>.<path>`); a plural is `{ one, other }` and flattens to
 *   `<key>.one` / `<key>.other`. Rust looks a key up in the user's language
 *   and falls back to English per key.
 * - `api-errors*.ts` exports `apiErrors`: the API's error messages. Rust writes
 *   them in English at the call site; `rust/catalogs/i18n/errors.<locale>.json`
 *   maps the English text (a gettext msgid) to the translation, and the server
 *   rewrites `error.message` for a request whose `Accept-Language` asks for
 *   it. `{0}`, `{1}`, ... stand for the values a `format!` message carries.
 *   The msgids are extracted from the Rust sources (`rust-i18n-extract.ts`) and
 *   listed in `rust/catalogs/i18n/error-msgids.json`.
 * - `emails.ts`, the system emails; `pnpm rust:emails` exports those.
 *
 * `locales.json` lists the languages that have any of the three. A language
 * without a module for some text uses English for it.
 *
 * Check rules: the English strings are the reference for the complete
 * languages, `nl`, `es` and `fr` (every key and placeholder); every extracted
 * message has a translation in each of them with the same placeholders, and no
 * translation is left over for a message that is gone. Other languages (`pt`)
 * may be partial.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { applyCatalog, hashText, parseCatalog, pluralCategoriesFor } from '../packages/core/i18n/src/translation-memory';
import { localeConfig } from '../packages/core/i18n/src/locales/index';
import { checkEmailFormat, emailFormatData, zoneTable, type ZoneTable } from './email-intl-format';
import { byCodeUnit, extractMessages } from './rust-i18n-extract';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localesDir = path.join(repo, 'packages', 'core', 'i18n', 'src', 'locales');
const catalogsDir = path.join(repo, 'packages', 'core', 'i18n', 'src', 'catalogs');
const outDir = path.join(repo, 'rust', 'catalogs', 'i18n');
const rustDir = path.join(repo, 'rust');

/** The languages whose translations must be complete (the rest may fall back to English). */
const COMPLETE = new Set(['nl', 'es', 'fr']);
const DEFAULT = 'en';

type Tree = { [key: string]: string | Tree };
type Strings = Record<string, string>;

function flatten(tree: Tree, prefix: string, out: Strings, where: string): void {
  for (const [key, value] of Object.entries(tree)) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[full] = value;
    else if (value && typeof value === 'object') flatten(value, full, out, where);
    else throw new Error(`${where}: ${full} is not a string`);
  }
}

const placeholders = (text: string): string[] =>
  [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort((a, b) => a.localeCompare(b));

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

const sortedEntries = (record: Strings): Strings =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => byCodeUnit(a, b)));

async function load<T>(file: string, exportName: string): Promise<T> {
  const mod = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  const value = mod[exportName];
  if (value === undefined) throw new Error(`${path.relative(repo, file)} must export ${exportName}`);
  return value as T;
}

interface LocaleFiles {
  locale: string;
  server: string[];
  errors: string[];
  emails: boolean;
}

function discover(): LocaleFiles[] {
  return readdirSync(localesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => {
      const files = readdirSync(path.join(localesDir, entry.name));
      return {
        locale: entry.name,
        server: files.filter((f) => /^server-[a-z0-9-]+\.ts$/.test(f)).sort(),
        errors: files.filter((f) => /^api-errors(?:-[a-z0-9-]+)?\.ts$/.test(f)).sort(),
        emails: files.includes('emails.ts'),
      };
    })
    .filter((l) => l.locale === DEFAULT || l.server.length > 0 || l.errors.length > 0 || l.emails)
    .sort((a, b) => (a.locale < b.locale ? -1 : 1));
}

/** `strings.<locale>.json` from each language's `server-*.ts`; returns the flattened strings per language. */
async function exportStrings(locales: LocaleFiles[], files: Map<string, string>): Promise<Map<string, Strings>> {
  const strings = new Map<string, Strings>();
  for (const l of locales) {
    if (l.server.length === 0) continue;
    const flat: Strings = {};
    for (const file of l.server) {
      const area = file.replace(/^server-/, '').replace(/\.ts$/, '');
      const tree = await load<Tree>(path.join(localesDir, l.locale, file), 'serverStrings');
      flatten(tree, area, flat, `${l.locale}/${file}`);
    }
    const sorted = sortedEntries(flat);
    strings.set(l.locale, sorted);
    files.set(`strings.${l.locale}.json`, json(sorted));
  }
  return strings;
}

/** Date patterns pick the tokens their language needs, so their placeholders may differ from English. */
const DATE_PATTERN = /^(email-)?format.(date|time)./;

/** A complete language has every English key, with the same placeholders, and no other. */
function checkStrings(locale: string, reference: Strings, own: Strings): string[] {
  const problems: string[] = [];
  for (const [key, text] of Object.entries(reference)) {
    const translated = own[key];
    if (translated === undefined) problems.push(`strings.${locale}: missing ${key}`);
    else if (!DATE_PATTERN.test(key) && placeholders(translated).join() !== placeholders(text).join()) {
      problems.push(`strings.${locale}: ${key} has other placeholders than English`);
    }
  }
  for (const key of Object.keys(own)) {
    if (!(key in reference)) problems.push(`strings.${locale}: ${key} is not in English`);
  }
  return problems;
}

/** A language's `api-errors*.ts`, merged; a message translated in two files is a problem. */
async function loadErrors(l: LocaleFiles, problems: string[]): Promise<Strings> {
  const map: Strings = {};
  for (const file of l.errors) {
    const part = await load<Strings>(path.join(localesDir, l.locale, file), 'apiErrors');
    for (const [id, text] of Object.entries(part)) {
      if (id in map) problems.push(`errors.${l.locale}: ${JSON.stringify(id)} is translated twice`);
      map[id] = text;
    }
  }
  return map;
}

/** The placeholders of a message, `{0}` included. */
const holes = (text: string): string => placeholders(text.replace(/\{(\d+)\}/g, '{n$1}')).join();

/** Every message translated (in a complete language), none left over, the same placeholders. */
function checkErrors(locale: string, msgids: string[], map: Strings): string[] {
  const problems: string[] = [];
  const known = new Set(msgids);
  const missing = msgids.filter((id) => !(id in map));
  if (COMPLETE.has(locale)) {
    for (const id of missing) problems.push(`errors.${locale}: not translated: ${JSON.stringify(id)}`);
  } else if (missing.length > 0) {
    console.warn(`errors.${locale}: ${missing.length} of ${msgids.length} messages are not translated yet (English is used)`);
  }
  for (const id of Object.keys(map)) {
    if (!known.has(id)) problems.push(`errors.${locale}: not an API message any more: ${JSON.stringify(id)}`);
  }
  for (const [id, text] of Object.entries(map)) {
    if (known.has(id) && holes(id) !== holes(text)) problems.push(`errors.${locale}: placeholders differ: ${JSON.stringify(id)}`);
  }
  return problems;
}

/** `error-msgids.json` from the Rust sources, and `errors.<locale>.json` from each language's `api-errors*.ts`. */
async function exportErrors(
  locales: LocaleFiles[],
  files: Map<string, string>,
  problems: string[],
  listDynamic: boolean,
): Promise<{ messages: number; dynamic: number; msgids: string[] }> {
  const extracted = extractMessages(rustDir);
  const msgids = [...new Set([...extracted.exact, ...extracted.patterns, ...extracted.entities])].sort(byCodeUnit);
  files.set(
    'error-msgids.json',
    json({
      exact: extracted.exact,
      patterns: extracted.patterns,
      entities: extracted.entities,
      dynamic: extracted.dynamic.length,
    }),
  );
  if (listDynamic) console.log(extracted.dynamic.join('\n'));
  for (const l of locales) {
    if (l.errors.length === 0) continue;
    const map = await loadErrors(l, problems);
    problems.push(...checkErrors(l.locale, msgids, map));
    files.set(`errors.${l.locale}.json`, json(sortedEntries(map)));
  }
  return { messages: msgids.length, dynamic: extracted.dynamic.length, msgids };
}


// ─────────────────────────────────────────────────────────────────────────
// The languages kept as a translation memory
// ─────────────────────────────────────────────────────────────────────────

/** Number and date data a translation cannot carry: written by `Intl`, as the Spanish and French modules are. */
const DATA_MODULES = new Set(['server-format.ts', 'server-email-format.ts']);

/** The language's Intl tag, from the registry the apps use. */
async function intlTagOf(locale: string): Promise<string> {
  const { localeConfig } = (await import(pathToFileURL(path.join(localesDir, 'index.ts')).href)) as {
    localeConfig: Record<string, { intlLocale: string }>;
  };
  const config = localeConfig[locale];
  if (!config) throw new Error(`${locale} is not in localeConfig (packages/core/i18n/src/locales/index.ts)`);
  return config.intlLocale;
}

/**
 * The languages with a translation memory and no TypeScript modules for the server's text. An experimental
 * language (its memory is still partial, see `localeConfig`) is left out: nobody can pick it yet.
 */
function discoverMemories(own: Set<string>): string[] {
  if (!existsSync(catalogsDir)) return [];
  const experimental = (locale: string): boolean =>
    (localeConfig as Record<string, { experimental: boolean } | undefined>)[locale]?.experimental ?? false;
  return readdirSync(catalogsDir)
    .filter((file) => file.endsWith('.ts'))
    .map((file) => file.replace(/\.ts$/, ''))
    .filter((locale) => !own.has(locale) && !experimental(locale))
    .sort();
}

async function readMemory(locale: string): Promise<Map<string, string>> {
  const mod = (await import(pathToFileURL(path.join(catalogsDir, `${locale}.ts`)).href)) as { default: string };
  return parseCatalog(mod.default);
}

/** The date a pattern is read off: 5 March 2026, a Thursday, so a one-digit day and month show whether the language pads them. */
const SAMPLE = new Date(Date.UTC(2026, 2, 5));

/** `{d}`, `{mon}`... pattern of a date as `Intl` writes it with `options`. */
function datePattern(intl: string, options: Intl.DateTimeFormatOptions): string {
  const parts = new Intl.DateTimeFormat(intl, { ...options, timeZone: 'UTC' }).formatToParts(SAMPLE);
  return parts
    .map((part) => {
      switch (part.type) {
        case 'day':
          return part.value.length > 1 ? '{dd}' : '{d}';
        case 'month':
          if (/^\d+$/.test(part.value)) return part.value.length > 1 ? '{mm}' : '{m}';
          return options.month === 'long' ? '{month}' : '{mon}';
        case 'year':
          return '{y}';
        default:
          return part.value;
      }
    })
    .join('');
}

/** What `Intl` calls the month (as a date writes it) or the weekday. */
function namePart(intl: string, options: Intl.DateTimeFormatOptions, date: Date, type: 'month' | 'weekday'): string {
  const parts = new Intl.DateTimeFormat(intl, { ...options, timeZone: 'UTC' }).formatToParts(date);
  return parts.find((part) => part.type === type)?.value ?? '';
}

const NUMERIC_PARTS = new Set(['integer', 'group', 'decimal', 'fraction']);

/** `format.number.*`: the separators and the percent pattern of a language. */
function numberData(intl: string): Strings {
  const number = new Intl.NumberFormat(intl);
  const parts = number.formatToParts(1234567.5);
  const group = parts.find((part) => part.type === 'group')?.value ?? '';
  let percent = '';
  let wrote = false;
  for (const part of new Intl.NumberFormat(intl, { style: 'percent', maximumFractionDigits: 1 }).formatToParts(0.125)) {
    if (!NUMERIC_PARTS.has(part.type)) percent += part.value;
    else if (!wrote) {
      percent += '{n}';
      wrote = true;
    }
  }
  return {
    'format.number.group': group,
    'format.number.decimal': parts.find((part) => part.type === 'decimal')?.value ?? '.',
    'format.number.minGroup': group !== '' && number.format(1234).includes(group) ? '1' : '2',
    'format.number.percent': percent,
  };
}

/** `format.currency.*`: whether the symbol comes before the number, and what sits between them. */
function currencyData(intl: string): Strings {
  const money = new Intl.NumberFormat(intl, { style: 'currency', currency: 'EUR' }).formatToParts(1234.5);
  const symbolAt = money.findIndex((part) => part.type === 'currency');
  const firstNumber = money.findIndex((part) => NUMERIC_PARTS.has(part.type));
  const before = symbolAt < firstNumber;
  const lastNumber = money.length - 1 - [...money].reverse().findIndex((part) => NUMERIC_PARTS.has(part.type));
  const between = before ? money.slice(symbolAt + 1, firstNumber) : money.slice(lastNumber + 1, symbolAt);
  return {
    'format.currency.position': before ? 'before' : 'after',
    'format.currency.space': between.map((part) => part.value).join(''),
  };
}

/**
 * A month or weekday name. `names` takes it from the translation memory for a language Intl has no data for
 * (Latin); a language that writes a day and a short month with digits (Bulgarian, Finnish) still has the name.
 */
function monthName(intl: string, style: 'short' | 'long', date: Date, names?: (english: string) => string | undefined): string {
  const options = { day: 'numeric', month: style } as const;
  const fromMemory = names?.(namePart('en-US', options, date, 'month'));
  let name = fromMemory ?? namePart(intl, options, date, 'month');
  if (/^\d+$/.test(name)) name = namePart(intl, { month: style }, date, 'month') || name;
  if (/^\d+$/.test(name)) name = namePart(intl, { month: 'long' }, date, 'month') || name;
  return name;
}

/** `format.month.*` and `format.weekday.*`: the names, short and long. */
function nameData(intl: string, names?: (english: string) => string | undefined): Strings {
  const out: Strings = {};
  for (let month = 1; month <= 12; month += 1) {
    const date = new Date(Date.UTC(2026, month - 1, 15));
    for (const style of ['short', 'long'] as const) out[`format.month.${style}.${month}`] = monthName(intl, style, date, names);
  }
  for (let weekday = 0; weekday < 7; weekday += 1) {
    const date = new Date(Date.UTC(2026, 0, 5 + weekday)); // 5 January 2026 is a Monday
    for (const style of ['short', 'long'] as const) {
      const options = { weekday: style } as const;
      const fromMemory = names?.(namePart('en-US', options, date, 'weekday'));
      out[`format.weekday.${style}.${weekday}`] = fromMemory ?? namePart(intl, options, date, 'weekday');
    }
  }
  return out;
}

/**
 * `format.*`, the data behind `weldsuite_i18n::format`, for a language written
 * from `Intl` (CLDR) instead of a hand-kept `server-format.ts`. `names` takes
 * month and weekday names from the translation memory for a language Intl has
 * no data for (Latin).
 */
function formatData(intl: string, names?: (english: string) => string | undefined): Strings {
  return {
    ...numberData(intl),
    ...currencyData(intl),
    'format.date.short': datePattern(intl, { year: 'numeric', month: '2-digit', day: '2-digit' }),
    'format.date.medium': datePattern(intl, { year: 'numeric', month: 'short', day: 'numeric' }),
    'format.date.long': datePattern(intl, { year: 'numeric', month: 'long', day: 'numeric' }),
    ...nameData(intl, names),
  };
}

/** Languages Intl has no data for: the tag stands in for numbers and dates, the names come from the memory. */
const NAMES_FROM_MEMORY = new Set(['la']);

/**
 * `strings.<locale>.json` and `errors.<locale>.json` of a language kept as a
 * translation memory: the English `server-*.ts` and API messages with the memory
 * applied. Only what the memory translated is written; the server reads English
 * for the rest, per key.
 */
async function exportMemory(
  locale: string,
  msgids: string[],
  files: Map<string, string>,
  zones: ZoneTable,
): Promise<{ strings: number; errors: number }> {
  const memory = await readMemory(locale);
  const intl = await intlTagOf(locale);
  const categories = pluralCategoriesFor(intl);
  const english = readdirSync(path.join(localesDir, DEFAULT)).filter(
    (f) => /^server-[a-z0-9-]+\.ts$/.test(f) && !DATA_MODULES.has(f),
  );

  const strings: Strings = {};
  for (const file of english.sort()) {
    const area = file.replace(/^server-/, '').replace(/\.ts$/, '');
    const tree = await load<Tree>(path.join(localesDir, DEFAULT, file), 'serverStrings');
    const source: Strings = {};
    const translated: Strings = {};
    flatten(tree, area, source, `en/${file}`);
    flatten(applyCatalog(tree, memory, categories), area, translated, `${locale}/${file}`);
    for (const [key, text] of Object.entries(translated)) {
      if (text !== source[key] || !(key in source)) strings[key] = text;
    }
  }
  const names = NAMES_FROM_MEMORY.has(locale) ? (text: string) => memory.get(hashText(text)) : undefined;
  Object.assign(strings, formatData(intl, names), emailFormatData(intl, zones));
  const sortedStrings = sortedEntries(strings);
  files.set(`strings.${locale}.json`, json(sortedStrings));

  const errors: Strings = {};
  for (const id of msgids) {
    const text = memory.get(hashText(id));
    if (text !== undefined && text !== id) errors[id] = text;
  }
  files.set(`errors.${locale}.json`, json(sortedEntries(errors)));
  return { strings: Object.keys(sortedStrings).length, errors: Object.keys(errors).length };
}

/**
 * Each language's `email-format.*` against `Intl`, which the TypeScript emails
 * use: what Rust writes from the exported strings (English under each language)
 * must be what `Intl` writes. Latin has no `Intl` data to compare with.
 */
function checkEmailFormats(locales: readonly string[], files: Map<string, string>, zones: ZoneTable): string[] {
  const read = (locale: string): Strings => JSON.parse(files.get(`strings.${locale}.json`) ?? '{}') as Strings;
  const english = read(DEFAULT);
  return locales
    .filter((locale) => !NAMES_FROM_MEMORY.has(locale))
    .flatMap((locale) => {
      const intl = (localeConfig as Record<string, { intlLocale: string }>)[locale]!.intlLocale;
      return checkEmailFormat(locale, intl, { ...english, ...read(locale) }, zones);
    });
}

/** Writes the files, or with `check` reports each one that differs; either way reports a file nothing exports any more. */
function syncFiles(files: Map<string, string>, check: boolean): string[] {
  const problems: string[] = [];
  mkdirSync(outDir, { recursive: true });
  for (const name of readdirSync(outDir)) {
    if (!files.has(name)) problems.push(`rust/catalogs/i18n/${name} is not exported any more: delete it`);
  }
  for (const [name, text] of files) {
    const file = path.join(outDir, name);
    const current = existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : null;
    if (current === text) continue;
    if (check) problems.push(`rust/catalogs/i18n/${name} is ${current === null ? 'missing' : 'stale'}`);
    else writeFileSync(file, text);
  }
  return problems;
}

function fail(problems: string[]): never {
  const shown = problems.slice(0, 60);
  console.error(shown.join('\n'));
  if (problems.length > shown.length) console.error(`... and ${problems.length - shown.length} more`);
  console.error('\nRun `pnpm rust:i18n`, translate what is missing, and commit rust/catalogs/i18n.');
  process.exit(1);
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  const problems: string[] = [];
  const files = new Map<string, string>();

  const locales = discover();
  const memories = discoverMemories(new Set(locales.map((l) => l.locale)));
  const all = [...locales.map((l) => l.locale), ...memories].sort((a, b) => (a < b ? -1 : 1));
  files.set('locales.json', json({ default: DEFAULT, locales: all }));

  const strings = await exportStrings(locales, files);
  const reference = strings.get(DEFAULT) ?? {};
  for (const locale of COMPLETE) {
    const own = strings.get(locale);
    if (own) problems.push(...checkStrings(locale, reference, own));
  }

  const errors = await exportErrors(locales, files, problems, process.argv.includes('--list-dynamic'));
  // The short zone names system emails write (`timeZoneName: 'short'`), per language: `rust/crates/emails`.
  const zones = zoneTable(all.map((locale) => (localeConfig as Record<string, { intlLocale: string }>)[locale]!.intlLocale));
  files.set('zone-names.json', json(zones));
  for (const locale of memories) await exportMemory(locale, errors.msgids, files, zones);
  problems.push(...checkEmailFormats(all, files, zones));
  // Every email locale module must be in the email registry: `pnpm rust:emails`
  // checks that, as it owns the registry.
  problems.push(...syncFiles(files, check));

  if (problems.length > 0) fail(problems);
  console.log(
    `${check ? 'checked' : 'wrote'} ${files.size} files: ${all.join(', ')}; ` +
      `${errors.messages} API messages (${errors.dynamic} dynamic, English only)`,
  );
}

void main();
