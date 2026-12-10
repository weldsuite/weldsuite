#!/usr/bin/env tsx
/**
 * Fills the translation memories (`src/catalogs/<locale>.ts`, see
 * `src/translation-memory.ts`) of the languages that have no hand-kept
 * TypeScript modules. The translating itself is done by whoever you hand the
 * chunk files to (an LLM agent, a translation vendor, a person); this script
 * prepares the work and checks and merges what comes back, so an English
 * string that is added or changed is translated again without redoing the rest.
 *
 *   pnpm i18n:translate status
 *       what each language has translated, of how many strings
 *   pnpm i18n:translate prepare --locale de --work <dir> [--sources web,api,mobile] [--chunk-chars 24000]
 *       writes <dir>/todo/de/NNN.tsv (+ NNN.json) for every string `de` lacks, the translator's brief
 *       (<dir>/brief.md, from translate-brief.md) and the language's glossary (<dir>/glossary/de.tsv,
 *       from ../glossaries/), so the chunks of one language use the same words
 *   pnpm i18n:translate check --locale de --work <dir> --chunk 007
 *       checks one answer file (<dir>/out/de/007.tsv) the way ingest will: `OK` or one line per problem
 *   pnpm i18n:translate ingest --locale de --work <dir> [--accept-identical]
 *       reads <dir>/out/de/NNN.tsv, keeps what passes the checks, merges it
 *       into src/catalogs/de.ts and lists what was rejected and why
 *   pnpm i18n:translate glossary-terms --work <dir>
 *       writes <dir>/glossary-terms.tsv: the terms to translate first, so the
 *       chunks of one language use the same words
 *   pnpm i18n:translate mobile
 *       writes apps/mobile-shared/strings/<source>/<locale>.json from the catalogs
 *
 * A chunk file is `<n>\t<English>\t<where it is>`; a plural group is `<n>.one`,
 * `<n>.other`, … lines. The answer is `<n>\t<translation>` (a group: one line
 * per plural category the language needs). In both, a newline is `\n`, a
 * backslash `\\` and a tab `\t`. Lines starting with `#` are comments.
 *
 * The English sources: the web namespaces (`src/locales/en/*.ts`, the
 * server's and the emails' included, minus the staff-only `admin.ts`), the API
 * error messages (`rust/catalogs/i18n/error-msgids.json`) and the mobile
 * strings (`apps/mobile-shared/strings/<app>/en.json`).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  PLURAL_ORDER,
  applyCatalog,
  catalogToModule,
  hashText,
  isPluralForms,
  parseCatalog,
  pluralCategoriesFor,
  pluralKey,
  type PluralCategory,
} from '../src/translation-memory.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const pkg = path.resolve(here, '..');
const repo = path.resolve(pkg, '../../..');
const enDir = path.join(pkg, 'src', 'locales', 'en');
const catalogDir = path.join(pkg, 'src', 'catalogs');
const mobileDir = path.join(repo, 'apps', 'mobile-shared', 'strings');
/** The product terms of each language (`English` TAB translation), kept so a later batch uses the same words. */
const glossaryDir = path.join(pkg, 'glossaries');
const msgidsFile = path.join(repo, 'rust', 'catalogs', 'i18n', 'error-msgids.json');

/** Namespaces nobody but WeldSuite staff reads: not translated. */
const STAFF_ONLY = new Set(['admin.ts']);

/** Orders strings by UTF-16 code unit, as `sort()` does, so file order, hashes and the answers' checks stay as they were. */
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

type SourceKind = 'web' | 'api' | 'mobile';
type Forms = Partial<Record<PluralCategory, string>>;

interface Unit {
  /** The catalog key: the hash of the string, or `<hash>` of a plural group (entries are `<key>.<category>`). */
  key: string;
  kind: 'string' | 'plural';
  text: string;
  forms: Forms;
  label: string;
  hint: string;
  count: number;
  source: SourceKind;
}

// ─────────────────────────────────────────────────────────────────────────
// The languages: what each is written in, for the brief and the checks
// ─────────────────────────────────────────────────────────────────────────

type Script = 'latin' | 'cyrillic' | 'greek';
const SCRIPT: Record<string, Script> = {
  be: 'cyrillic',
  bg: 'cyrillic',
  mk: 'cyrillic',
  ru: 'cyrillic',
  sr: 'cyrillic',
  uk: 'cyrillic',
  el: 'greek',
};

/** The locales this tool fills: every language except English and Dutch (and the TS-only ones for web text). */
const CATALOG_LOCALES = [
  'sq', 'be', 'bs', 'bg', 'ca', 'hr', 'cs', 'da', 'et', 'fi', 'de', 'el', 'hu', 'is', 'ga', 'it', 'la', 'lv', 'lt',
  'lb', 'mk', 'mt', 'cnr', 'no', 'pl', 'pt', 'ro', 'rm', 'ru', 'se', 'sr', 'sk', 'sl', 'sv', 'tr', 'uk', 'es', 'fr',
];

/** The Intl tag of each locale, for its plural categories (kept in step with `locales/index.ts`). */
async function intlTagOf(locale: string): Promise<string> {
  const { localeConfig } = await import('../src/locales/index.ts');
  const config = (localeConfig as Record<string, { intlLocale: string }>)[locale];
  if (!config) throw new Error(`${locale} is not in localeConfig`);
  return config.intlLocale;
}

// ─────────────────────────────────────────────────────────────────────────
// Reading the English sources
// ─────────────────────────────────────────────────────────────────────────

const PLACEHOLDER = /\{\{[^{}]*\}\}|\{[^{}\s]*\}|\$\{[^}]*\}|<\/?[A-Za-z][^<>]*>|%[sd]/g;
const BRAND = /\bWeld[A-Z][A-Za-z]*|\bWeldSuite\b/g;
const URL_LIKE = /https?:\/\/[^\s)"'>]+/g;

/**
 * The text with its placeholders, URLs and brand names blanked out, for counting what is left to translate.
 * They become spaces, not nothing, so the pieces around one never join into something else (a tag, a word).
 */
function withoutKept(text: string): string {
  return text.replace(PLACEHOLDER, ' ').replace(URL_LIKE, ' ').replace(BRAND, ' ');
}

function hasLetters(text: string): boolean {
  return /\p{L}/u.test(withoutKept(text));
}

async function readWebSources(): Promise<Array<{ label: string; tree: unknown }>> {
  const files = readdirSync(enDir)
    .filter((f) => f.endsWith('.ts') && f !== 'index.ts' && !STAFF_ONLY.has(f))
    .sort(byCodeUnit);
  const out: Array<{ label: string; tree: unknown }> = [];
  for (const file of files) {
    const mod = (await import(pathToFileURL(path.join(enDir, file)).href)) as Record<string, unknown>;
    out.push({ label: `web/${file}`, tree: mod });
  }
  return out;
}

function readApiSource(): Array<{ label: string; tree: unknown }> {
  const ids = JSON.parse(readFileSync(msgidsFile, 'utf8')) as { exact: string[]; patterns: string[]; entities: string[] };
  const all = [...new Set([...ids.exact, ...ids.patterns, ...ids.entities])].sort(byCodeUnit);
  return [{ label: 'api-errors', tree: all }];
}

/** A language's name in itself (`languageNames`): data every language shares, never translated. */
const DATA_KEYS = ['languageNames'];

function readMobileEnglish(dir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(path.join(mobileDir, dir, 'en.json'), 'utf8')) as Record<string, unknown>;
}

function readMobileSources(): Array<{ label: string; tree: unknown }> {
  return readdirSync(mobileDir)
    .sort(byCodeUnit)
    .filter((dir) => existsSync(path.join(mobileDir, dir, 'en.json')))
    .map((dir) => {
      const tree = readMobileEnglish(dir);
      for (const key of DATA_KEYS) delete tree[key];
      return { label: `mobile/${dir}`, tree };
    });
}

/** Every distinct translatable string and plural group of the chosen sources, in order of first appearance. */
async function collectUnits(kinds: ReadonlySet<SourceKind>): Promise<Unit[]> {
  const sources: Array<{ label: string; tree: unknown; source: SourceKind }> = [];
  if (kinds.has('web')) sources.push(...(await readWebSources()).map((s) => ({ ...s, source: 'web' as const })));
  if (kinds.has('api')) sources.push(...readApiSource().map((s) => ({ ...s, source: 'api' as const })));
  if (kinds.has('mobile')) sources.push(...readMobileSources().map((s) => ({ ...s, source: 'mobile' as const })));

  const units = new Map<string, Unit>();
  const claimed = new Map<string, string>();
  const add = (unit: Unit, identity: string) => {
    const other = claimed.get(unit.key);
    if (other !== undefined && other !== identity) throw new Error(`hash collision: ${JSON.stringify(other)} and ${JSON.stringify(identity)}`);
    claimed.set(unit.key, identity);
    const known = units.get(unit.key);
    if (known) known.count += 1;
    else units.set(unit.key, unit);
  };

  for (const { label, tree, source } of sources) {
    const walk = (node: unknown, trail: string[]): void => {
      const hint = trail.slice(-2).join('.');
      if (typeof node === 'string') {
        if (hasLetters(node)) add({ key: hashText(node), kind: 'string', text: node, forms: {}, label, hint, count: 1, source }, node);
      } else if (Array.isArray(node)) {
        node.forEach((value, i) => walk(value, [...trail, String(i)]));
      } else if (isPluralForms(node)) {
        const forms = node as Forms;
        if (Object.values(forms).some((text) => hasLetters(text ?? ''))) {
          const key = pluralKey(forms);
          add({ key, kind: 'plural', text: forms.other ?? '', forms, label, hint, count: 1, source }, JSON.stringify(forms));
        }
      } else if (node && typeof node === 'object') {
        for (const [name, value] of Object.entries(node)) walk(value, [...trail, name]);
      }
    };
    walk(tree, []);
  }
  return [...units.values()];
}

// ─────────────────────────────────────────────────────────────────────────
// Catalog files
// ─────────────────────────────────────────────────────────────────────────

const catalogPath = (locale: string): string => path.join(catalogDir, `${locale}.ts`);

async function readCatalog(locale: string): Promise<Map<string, string>> {
  const file = catalogPath(locale);
  if (!existsSync(file)) return new Map();
  const mod = (await import(`${pathToFileURL(file).href}?t=${Date.now()}`)) as { default: string };
  return parseCatalog(mod.default);
}

async function writeCatalog(locale: string, entries: Map<string, string>): Promise<void> {
  const { localeConfig } = await import('../src/locales/index.ts');
  const config = (localeConfig as Record<string, { englishName: string }>)[locale];
  const header =
    `// Generated by \`pnpm i18n:translate ingest\` from the English strings. Do not edit by hand:\n` +
    `// a translation memory, see ../translation-memory.ts. ${config?.englishName ?? locale} (${locale}): ${entries.size} entries.`;
  mkdirSync(catalogDir, { recursive: true });
  writeFileSync(catalogPath(locale), catalogToModule(entries, header));
}

function isDone(unit: Unit, catalog: Map<string, string>): boolean {
  return unit.kind === 'string' ? catalog.has(unit.key) : catalog.has(`${unit.key}.other`);
}

// ─────────────────────────────────────────────────────────────────────────
// Chunk files
// ─────────────────────────────────────────────────────────────────────────

const escapeField = (text: string): string =>
  text.replaceAll('\\', String.raw`\\`).replace(/\r?\n/g, String.raw`\n`).replaceAll('\t', String.raw`\t`);
const FIELD_ESCAPES: Record<string, string> = { n: '\n', t: '\t', '\\': '\\' };
const unescapeField = (text: string): string => text.replace(/\\([nt\\])/g, (_m, ch: string) => FIELD_ESCAPES[ch] ?? ch);

interface ChunkManifest {
  locale: string;
  categories: PluralCategory[];
  /** `[n, key, kind]` for each numbered unit of the chunk file. */
  units: Array<[number, string, 'string' | 'plural']>;
}

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function needWork(): string {
  const work = arg('work');
  if (!work) throw new Error('--work <dir> is required');
  return path.resolve(work);
}

function kindsFromArgs(locale: string): Set<SourceKind> {
  const given = arg('sources');
  if (given) return new Set(given.split(',').map((s) => s.trim()) as SourceKind[]);
  // Spanish and French have hand-kept web modules: only the mobile strings are missing.
  return locale === 'es' || locale === 'fr' ? new Set<SourceKind>(['mobile']) : new Set<SourceKind>(['web', 'api', 'mobile']);
}

/** The numbered texts of a unit in a chunk file: `<n>` for a string, `<n>.<category>` for each form of a plural group. */
function unitParts(unit: Unit, n: number): Array<[string, string]> {
  if (unit.kind === 'string') return [[String(n), unit.text]];
  const parts: Array<[string, string]> = [];
  for (const category of PLURAL_ORDER) {
    const text = unit.forms[category];
    if (text !== undefined) parts.push([`${n}.${category}`, text]);
  }
  return parts;
}

async function prepare(): Promise<void> {
  const locale = arg('locale');
  if (!locale) throw new Error('--locale is required');
  const work = needWork();
  const limit = Number(arg('chunk-chars', '24000'));
  const catalog = await readCatalog(locale);
  const rejects = readRejects(work, locale);
  const categories = pluralCategoriesFor(await intlTagOf(locale));
  const todo = (await collectUnits(kindsFromArgs(locale))).filter((unit) => !isDone(unit, catalog));

  const dir = path.join(work, 'todo', locale);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  copyFileSync(path.join(here, 'translate-brief.md'), path.join(work, 'brief.md'));
  const glossary = path.join(glossaryDir, `${locale}.tsv`);
  if (existsSync(glossary)) {
    mkdirSync(path.join(work, 'glossary'), { recursive: true });
    copyFileSync(glossary, path.join(work, 'glossary', `${locale}.tsv`));
  }

  let chunk = 0;
  let lines: string[] = [];
  let manifest: ChunkManifest = { locale, categories, units: [] };
  let size = 0;
  let n = 0;
  let label = '';
  const flush = () => {
    if (manifest.units.length === 0) return;
    chunk += 1;
    const id = String(chunk).padStart(3, '0');
    writeFileSync(path.join(dir, `${id}.tsv`), `${lines.join('\n')}\n`);
    writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(manifest));
    lines = [];
    manifest = { locale, categories, units: [] };
    size = 0;
    n = 0;
    label = '';
  };

  for (const unit of todo) {
    if (size >= limit) flush();
    if (unit.label !== label) {
      lines.push(`# ${unit.label}`);
      label = unit.label;
    }
    n += 1;
    const retry = rejects.get(unit.key);
    for (const [id, text] of unitParts(unit, n)) {
      // Where a string sits only matters for short ones ("Open", "Draft"); a sentence explains itself.
      const tail = [text.length <= 30 ? unit.hint : '', retry ? `retry: ${retry}` : ''].filter(Boolean).join('\t');
      lines.push([id, escapeField(text), tail].filter(Boolean).join('\t'));
      size += text.length + 12;
    }
    manifest.units.push([n, unit.key, unit.kind]);
  }
  flush();
  console.log(`${locale}: ${todo.length} units to translate in ${chunk} chunk file(s) at ${dir}`);
}

// ─────────────────────────────────────────────────────────────────────────
// Checking an answer
// ─────────────────────────────────────────────────────────────────────────

function tokensOf(text: string): string {
  const found = text.match(PLACEHOLDER) ?? [];
  const marks = [...(text.match(/\*\*/g) ?? []), ...(text.match(/`/g) ?? [])];
  return [...found, ...marks].sort(byCodeUnit).join('\u0000');
}

function letterScript(char: string): 'latin' | 'cyrillic' | 'greek' | 'other' {
  if (/\p{Script=Latin}/u.test(char)) return 'latin';
  if (/\p{Script=Cyrillic}/u.test(char)) return 'cyrillic';
  if (/\p{Script=Greek}/u.test(char)) return 'greek';
  return 'other';
}

function wrongScript(text: string, locale: string): boolean {
  const letters = withoutKept(text).match(/\p{L}/gu) ?? [];
  if (letters.length < 6) return false;
  const expected = SCRIPT[locale] ?? 'latin';
  const right = letters.filter((ch) => letterScript(ch) === expected).length;
  return expected === 'latin' ? right / letters.length < 0.85 : right / letters.length < 0.5;
}

const distinctPlaceholders = (text: string): string => [...new Set(text.match(PLACEHOLDER) ?? [])].sort(byCodeUnit).join('\u0000');

/**
 * `placeholders` when the translation does not carry the source's placeholders (and `**` and backticks).
 * `forPlural` relaxes the `{count}` rule of a singular form: every form of a group carries the placeholders of
 * English's `other` form, `{count}` included even in a singular that English writes as "1 invoice": it reads
 * the same for 1, and is right for the languages whose `one` is also 21, 31, ... (Android lint rejects a
 * numberless one).
 */
function placeholderProblem(source: string, translation: string, forPlural: boolean): string | null {
  const same = forPlural
    ? distinctPlaceholders(source) === distinctPlaceholders(translation)
    : tokensOf(source) === tokensOf(translation);
  return same ? null : 'placeholders';
}

/** `brand` or `url` when the translation dropped a name or a link the source has. */
function keptTextProblem(source: string, translation: string): string | null {
  if ((source.match(BRAND) ?? []).some((brand) => !translation.includes(brand))) return 'brand';
  if ((source.match(URL_LIKE) ?? []).some((url) => !translation.includes(url))) return 'url';
  return null;
}

/** `newlines` or `length` when the translation is not the source's shape or size. */
function shapeProblem(source: string, translation: string): string | null {
  if ((source.match(/\n/g) ?? []).length !== (translation.match(/\n/g) ?? []).length) return 'newlines';
  const tooLong = translation.length > source.length * 4 + 20;
  const tooShort = translation.length < source.length * 0.25;
  return source.length >= 12 && (tooLong || tooShort) ? 'length' : null;
}

/** `script` or `identical`: the translation is in the wrong script, or is the English text left as it is. */
function untranslatedProblem(source: string, translation: string, locale: string, acceptIdentical: boolean): string | null {
  const unchanged = translation === source;
  // A text kept as it is (an example value, a name) is Latin in a Cyrillic language: `--accept-identical` allows it.
  if (wrongScript(translation, locale) && !(acceptIdentical && unchanged)) return 'script';
  if (acceptIdentical || !unchanged || source.split(/\s+/).length < 4) return null;
  return /[a-z]/.test(withoutKept(source)) ? 'identical' : null;
}

/** Why a translation is not acceptable, or `null`. */
function problemWith(source: string, translation: string, locale: string, acceptIdentical: boolean, forPlural = false): string | null {
  if (translation.trim() === '') return 'empty';
  if (/\[(TRANSLATE|REVIEW)\]/.test(translation)) return 'marker';
  return (
    placeholderProblem(source, translation, forPlural) ??
    keptTextProblem(source, translation) ??
    shapeProblem(source, translation) ??
    untranslatedProblem(source, translation, locale, acceptIdentical)
  );
}

/** The translation with the source's own leading and trailing whitespace, which a line-based answer loses. */
function withSourceSpacing(source: string, translation: string): string {
  const lead = source.slice(0, source.length - source.trimStart().length);
  const trail = source.slice(source.trimEnd().length);
  return `${lead}${translation.trim()}${trail}`;
}

function rejectsPath(work: string, locale: string): string {
  return path.join(work, 'rejects', `${locale}.json`);
}

function readRejects(work: string, locale: string): Map<string, string> {
  const file = rejectsPath(work, locale);
  return existsSync(file) ? new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, string>)) : new Map();
}

/** What `ingest` is filling: the catalog, the answers' checks and what has been kept or turned down so far. */
interface Ingest {
  locale: string;
  acceptIdentical: boolean;
  catalog: Map<string, string>;
  rejects: Map<string, string>;
  reasons: Map<string, number>;
  accepted: number;
}

/** The `<n>` or `<n>.<category>` to text map of an answer file (comments, hint columns and bad lines are dropped). */
function readAnswers(answerFile: string): Map<string, string> {
  const answers = new Map<string, string>();
  for (const raw of readFileSync(answerFile, 'utf8').split(/\r?\n/)) {
    const tab = raw.indexOf('\t');
    if (raw.startsWith('#') || tab <= 0) continue;
    const label = raw.slice(0, tab).trim();
    // Only the second column: a model that echoes the hint column back is not an error.
    const rest = raw.slice(tab + 1).split('\t')[0] ?? '';
    if (/^\d+(\.[a-z]+)?$/.test(label)) answers.set(label, unescapeField(rest));
  }
  return answers;
}

/** Stores the answer of a plain string, or says why it cannot be. */
function takeString(state: Ingest, unit: Unit, answer: string | undefined): string | null {
  if (answer === undefined) return 'missing';
  const reason = problemWith(unit.text, answer, state.locale, state.acceptIdentical);
  if (!reason) state.catalog.set(unit.key, withSourceSpacing(unit.text, answer));
  return reason;
}

/** Stores the answers of a plural group (all its categories or none), or says why they cannot be. */
function takePlural(state: Ingest, unit: Unit, n: number, categories: readonly PluralCategory[], answers: Map<string, string>): string | null {
  const entries: Array<[string, string]> = [];
  for (const category of categories) {
    const answer = answers.get(`${n}.${category}`);
    if (answer === undefined) return `missing ${category}`;
    const reason = problemWith(unit.forms.other ?? '', answer, state.locale, state.acceptIdentical, true);
    if (reason) return reason;
    entries.push([category, withSourceSpacing(unit.forms[category] ?? unit.forms.other ?? '', answer)]);
  }
  for (const [category, text] of entries) state.catalog.set(`${unit.key}.${category}`, text);
  return null;
}

/** Checks and takes the answers of one chunk. */
function ingestChunk(state: Ingest, manifest: ChunkManifest, units: Map<string, Unit>, answers: Map<string, string>): void {
  for (const [n, key, kind] of manifest.units) {
    const unit = units.get(key);
    if (!unit) continue;
    const reason =
      kind === 'string' ? takeString(state, unit, answers.get(String(n))) : takePlural(state, unit, n, manifest.categories, answers);
    if (reason) {
      state.rejects.set(key, reason);
      state.reasons.set(reason, (state.reasons.get(reason) ?? 0) + 1);
    } else {
      state.rejects.delete(key);
      state.accepted += 1;
    }
  }
}

/** An answer older than its chunk belongs to an earlier `prepare` (the ids may mean other strings now). */
function hasFreshAnswer(answerFile: string, manifestFile: string): boolean {
  return existsSync(answerFile) && statSync(answerFile).mtimeMs >= statSync(manifestFile).mtimeMs;
}

async function ingest(): Promise<void> {
  const locale = arg('locale');
  if (!locale) throw new Error('--locale is required');
  const work = needWork();
  const todoDir = path.join(work, 'todo', locale);
  const outDir = path.join(work, 'out', locale);
  if (!existsSync(todoDir)) throw new Error(`${todoDir} does not exist: run prepare first`);

  const units = new Map((await collectUnits(kindsFromArgs(locale))).map((u) => [u.key, u]));
  const state: Ingest = {
    locale,
    acceptIdentical: flag('accept-identical'),
    catalog: await readCatalog(locale),
    rejects: readRejects(work, locale),
    reasons: new Map(),
    accepted: 0,
  };
  let missingFiles = 0;

  for (const file of readdirSync(todoDir).filter((f) => f.endsWith('.json')).sort(byCodeUnit)) {
    const answerFile = path.join(outDir, `${file.replace(/\.json$/, '')}.tsv`);
    const manifestFile = path.join(todoDir, file);
    if (!hasFreshAnswer(answerFile, manifestFile)) {
      missingFiles += 1;
      continue;
    }
    const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as ChunkManifest;
    ingestChunk(state, manifest, units, readAnswers(answerFile));
  }

  await writeCatalog(locale, state.catalog);
  mkdirSync(path.dirname(rejectsPath(work, locale)), { recursive: true });
  writeFileSync(rejectsPath(work, locale), JSON.stringify(Object.fromEntries(state.rejects), null, 1));
  const rejected = [...state.reasons.values()].reduce((a, b) => a + b, 0);
  const summary = [...state.reasons.entries()].map(([reason, count]) => `${reason}: ${count}`).join(', ');
  const detail = summary ? ` (${summary})` : '';
  console.log(`${locale}: accepted ${state.accepted}; rejected ${rejected}${detail}; chunk files without an answer: ${missingFiles}`);
}

/**
 * Why one answer would be turned down by `ingest`, or `null`. A text kept as the English is flagged softly:
 * for a name, a code or a list of values (`Google Drive`, `todo, in_progress`) that is right, and `ingest`
 * leaves it out so the English shows, which reads the same.
 */
function answerProblem(source: string, answer: string | undefined, locale: string, forPlural: boolean): string | null {
  if (answer === undefined) return 'missing';
  const reason = problemWith(source, answer, locale, false, forPlural);
  if (answer === source && (reason === 'script' || reason === 'identical')) {
    return `${reason}: the English as it is (fine for a name, a code or a list of values)`;
  }
  return reason;
}

/** One chunk as `check` reads it: the English (`todo/`) and the translator's answers (`out/`). */
interface CheckedChunk {
  locale: string;
  manifest: ChunkManifest;
  source: Map<string, string>;
  answers: Map<string, string>;
}

/** The problems of one numbered unit of a chunk, as `id<TAB>reason<TAB>English` lines. */
function unitProblems(chunk: CheckedChunk, n: number, kind: 'string' | 'plural'): string[] {
  const { locale, manifest, source, answers } = chunk;
  if (kind === 'string') {
    const english = source.get(String(n)) ?? '';
    const reason = answerProblem(english, answers.get(String(n)), locale, false);
    return reason ? [`${n}\t${reason}\t${escapeField(english)}`] : [];
  }
  const english = source.get(`${n}.other`) ?? '';
  return manifest.categories.flatMap((category) => {
    const answer = answers.get(`${n}.${category}`);
    const reason = answer === undefined ? `missing ${category}` : answerProblem(english, answer, locale, true);
    return reason ? [`${n}.${category}\t${reason}\t${escapeField(english)}`] : [];
  });
}

/** `check`: one answer file against its chunk, for the translator to fix before `ingest`. */
function check(): void {
  const locale = arg('locale');
  if (!locale) throw new Error('--locale is required');
  const work = needWork();
  const chunk = (arg('chunk') ?? '').replace(/\.tsv$/, '').padStart(3, '0');
  if (!/^\d+$/.test(chunk)) throw new Error('--chunk <NNN> is required');
  const answerFile = path.join(work, 'out', locale, `${chunk}.tsv`);
  if (!existsSync(answerFile)) throw new Error(`${answerFile} does not exist`);
  const checked: CheckedChunk = {
    locale,
    manifest: JSON.parse(readFileSync(path.join(work, 'todo', locale, `${chunk}.json`), 'utf8')) as ChunkManifest,
    source: readAnswers(path.join(work, 'todo', locale, `${chunk}.tsv`)),
    answers: readAnswers(answerFile),
  };
  const problems = checked.manifest.units.flatMap(([n, , kind]) => unitProblems(checked, n, kind));
  console.log(problems.length > 0 ? problems.join('\n') : 'OK');
  if (problems.length > 0) process.exitCode = 1;
}

// ─────────────────────────────────────────────────────────────────────────
// status, glossary-terms, mobile
// ─────────────────────────────────────────────────────────────────────────

async function status(): Promise<void> {
  const rows: string[] = [];
  const all = await collectUnits(new Set<SourceKind>(['web', 'api', 'mobile']));
  const mobileOnly = await collectUnits(new Set<SourceKind>(['mobile']));
  for (const locale of CATALOG_LOCALES) {
    const catalog = await readCatalog(locale);
    const want = locale === 'es' || locale === 'fr' ? mobileOnly : all;
    const done = want.filter((u) => isDone(u, catalog)).length;
    rows.push(`${locale.padEnd(4)} ${String(done).padStart(6)} / ${String(want.length).padEnd(6)} ${((100 * done) / want.length).toFixed(1).padStart(5)}%`);
  }
  console.log(rows.join('\n'));
}

async function glossaryTerms(): Promise<void> {
  const work = needWork();
  const units = (await collectUnits(new Set<SourceKind>(['web', 'api', 'mobile']))).filter((u) => u.kind === 'string');
  const frequent = units.filter((u) => u.count >= 25 && u.text.length <= 28).sort((a, b) => b.count - a.count);
  const domain = [
    'Invoice', 'Bill', 'Customer', 'Supplier', 'Contact', 'Company', 'Lead', 'Opportunity', 'Deal', 'Pipeline', 'Quote', 'Ticket',
    'Workspace', 'Member', 'Role', 'Permission', 'Project', 'Task', 'Sprint', 'Board', 'Document', 'Spreadsheet', 'Form', 'Campaign',
    'Subscription', 'Plan', 'Credits', 'Warehouse', 'Inventory', 'Order', 'Product', 'Payment', 'Journal entry', 'Ledger', 'Tax', 'VAT',
    'Payroll', 'Employee', 'Leave', 'Timesheet', 'Meeting', 'Calendar', 'Event', 'Mailbox', 'Inbox', 'Draft', 'Template', 'Signature',
    'Integration', 'Webhook', 'API key', 'Automation', 'Workflow', 'Agent', 'Domain', 'DNS record', 'Dashboard', 'Report', 'Analytics',
    'Settings', 'Notification', 'Attachment', 'Comment', 'Assignee', 'Due date', 'Priority', 'Archive', 'Export', 'Import', 'Sign in',
    'Sign out', 'Password', 'Vault', 'Secret', 'Balance', 'Budget', 'Expense', 'Revenue', 'Reconciliation', 'Fiscal year', 'Credit note',
    'Purchase order', 'Stock', 'Shipment', 'Refund', 'Discount', 'Knowledge base', 'Article', 'Conversation', 'Channel', 'Call', 'Voicemail',
  ];
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const text of [...domain, ...frequent.map((u) => u.text)]) {
    if (seen.has(text)) continue;
    seen.add(text);
    lines.push(`${lines.length + 1}\t${escapeField(text)}`);
  }
  mkdirSync(work, { recursive: true });
  writeFileSync(path.join(work, 'glossary-terms.tsv'), `${lines.join('\n')}\n`);
  console.log(`${lines.length} terms written to ${path.join(work, 'glossary-terms.tsv')}`);
}

/**
 * Languages whose CLDR rules have a `many` that whole numbers 0 to 200 never reach (a million in French, a
 * fraction in Czech). Android lint wants a `<plurals>` to carry every quantity of its language, so the
 * mobile files get `many` = `other` for them.
 */
const REACHES_MANY_ONLY_BEYOND_200 = new Set(['es', 'fr', 'it', 'pt', 'ca', 'cs', 'sk', 'lt']);

function withManyForms(tree: unknown, locale: string): unknown {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (typeof node !== 'object' || node === null) return node;
    if (isPluralForms(node)) {
      return REACHES_MANY_ONLY_BEYOND_200.has(locale) && node.many === undefined ? { ...node, many: node.other } : node;
    }
    return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, walk(value)]));
  };
  return walk(tree);
}

/**
 * `apps/mobile-shared/strings/<app>/<locale>.json` for every catalog language, from the catalogs. An
 * experimental language (see `localeConfig`: its memory is still partial) gets none, unless `--locale` names it.
 */
async function mobile(): Promise<void> {
  const { localeConfig } = await import('../src/locales/index.ts');
  const apps = readdirSync(mobileDir).filter((dir) => existsSync(path.join(mobileDir, dir, 'en.json')));
  const experimental = (l: string): boolean => (localeConfig as Record<string, { experimental: boolean }>)[l]?.experimental ?? false;
  const locales = (process.argv.includes('--locale') ? [arg('locale') as string] : CATALOG_LOCALES.filter((l) => !experimental(l))).filter((l) => l in localeConfig);
  let written = 0;
  for (const locale of locales) {
    const catalog = await readCatalog(locale);
    const categories = pluralCategoriesFor((localeConfig as Record<string, { intlLocale: string }>)[locale]!.intlLocale);
    for (const app of apps) {
      const en = JSON.parse(readFileSync(path.join(mobileDir, app, 'en.json'), 'utf8')) as unknown;
      const tree = withManyForms(applyCatalog(en, catalog, categories), locale);
      writeFileSync(path.join(mobileDir, app, `${locale}.json`), `${JSON.stringify(tree, null, 2)}\n`);
      written += 1;
    }
  }
  console.log(`wrote ${written} mobile string files`);
}

const commands: Record<string, () => Promise<void> | void> = { status, prepare, check, ingest, 'glossary-terms': glossaryTerms, mobile };
const command = process.argv[2] ?? '';
const run = commands[command];
if (!run) {
  console.error(`Usage: i18n-translate.mts <${Object.keys(commands).join('|')}> [options] (see the header of this file)`);
  process.exit(2);
}
try {
  await run();
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
