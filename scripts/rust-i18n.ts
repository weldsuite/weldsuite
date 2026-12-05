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

import { byCodeUnit, extractMessages } from './rust-i18n-extract';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const localesDir = path.join(repo, 'packages', 'core', 'i18n', 'src', 'locales');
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
): Promise<{ messages: number; dynamic: number }> {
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
  return { messages: msgids.length, dynamic: extracted.dynamic.length };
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
  files.set('locales.json', json({ default: DEFAULT, locales: locales.map((l) => l.locale) }));

  const strings = await exportStrings(locales, files);
  const reference = strings.get(DEFAULT) ?? {};
  for (const locale of COMPLETE) {
    const own = strings.get(locale);
    if (own) problems.push(...checkStrings(locale, reference, own));
  }

  const errors = await exportErrors(locales, files, problems, process.argv.includes('--list-dynamic'));
  // Every email locale module must be in the email registry: `pnpm rust:emails`
  // checks that, as it owns the registry.
  problems.push(...syncFiles(files, check));

  if (problems.length > 0) fail(problems);
  console.log(
    `${check ? 'checked' : 'wrote'} ${files.size} files: ${locales.map((l) => l.locale).join(', ')}; ` +
      `${errors.messages} API messages (${errors.dynamic} dynamic, English only)`,
  );
}

void main();
