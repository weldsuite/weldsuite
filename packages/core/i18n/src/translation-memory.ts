/**
 * Translation memory: how the languages without hand-kept TypeScript modules
 * are stored and applied.
 *
 * `nl`, `es` and `fr` are a TypeScript module per namespace, edited next to
 * English. The other languages (`packages/core/i18n/src/catalogs/<locale>.ts`)
 * are a translation memory instead: one entry per distinct English string,
 * keyed by a hash of that string. The English tree stays the only source of
 * structure, so a language is ~1.4 MB, not another copy of every namespace, and
 * an English string that changes (a new hash) simply reads in English until it
 * is translated again, never as a stale or shifted translation.
 *
 * - A string `"Save"` is the entry `<hash("Save")> <translation>`.
 * - A plural group (`{ one, other }`) is one entry per category the language
 *   needs, keyed `<hash of the English forms>.<category>`, so Polish gets its
 *   `few` and `many` without English having them.
 * - A catalog file is a template literal of those lines. A value escapes `\`
 *   as `\\` and a newline as `\n`; the file escapes `\`, a backtick and `${`
 *   once more for the template literal.
 *
 * The scripts (`packages/core/i18n/scripts/i18n-translate.mts`) and the
 * runtime (`locales/index.ts`) use this one module, so what is written is what
 * is read.
 */

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

/** The order plural forms are keyed in; also the order they are written. */
export const PLURAL_ORDER: readonly PluralCategory[] = ['zero', 'one', 'two', 'few', 'many', 'other'];

const PLURAL_SET: ReadonlySet<string> = new Set(PLURAL_ORDER);

/** A translation memory: hash (or `<hash>.<category>`) to text. */
export type Catalog = ReadonlyMap<string, string>;

type Tree = { [key: string]: unknown };

/** cyrb53 (53 bits, synchronous, no dependencies), as base 36. */
export function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

function isTree(value: unknown): value is Tree {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether an object is a plural group: only plural categories as keys, `other` present, strings. */
export function isPluralForms(value: unknown): value is Partial<Record<PluralCategory, string>> & { other: string } {
  if (!isTree(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length > 0 &&
    keys.includes('other') &&
    keys.every((key) => PLURAL_SET.has(key) && typeof value[key] === 'string')
  );
}

/** The catalog key of a plural group: the hash of its English forms in category order. */
export function pluralKey(forms: Partial<Record<PluralCategory, string>>): string {
  return hashText(
    PLURAL_ORDER.filter((category) => typeof forms[category] === 'string')
      .map((category) => `${category}:${forms[category]}`)
      .join('\u0001'),
  );
}

/**
 * The plural categories a language needs for whole numbers (what a counter can
 * show), from CLDR through `Intl.PluralRules`. Fractions-only categories such
 * as Czech `many` or Catalan, Italian and Portuguese `many` (millions) are not
 * included. `other` is always there and last: for Polish, Russian and the like
 * whole numbers never reach it, but fractions do (1.5 files), and `plural()`
 * falls back to it.
 */
export function pluralCategoriesFor(intlLocale: string): PluralCategory[] {
  let rules: Intl.PluralRules;
  try {
    rules = new Intl.PluralRules(intlLocale);
  } catch {
    return ['one', 'other'];
  }
  const seen = new Set<string>(['other']);
  for (let n = 0; n <= 200; n++) seen.add(rules.select(n));
  return PLURAL_ORDER.filter((category) => seen.has(category));
}

// ─────────────────────────────────────────────────────────────────────────
// Reading and writing a catalog
// ─────────────────────────────────────────────────────────────────────────

function escapeValue(text: string): string {
  return text.replaceAll('\\', String.raw`\\`).replace(/\r?\n/g, String.raw`\n`);
}

function unescapeValue(text: string): string {
  return text.replace(/\\([n\\])/g, (_match, ch: string) => (ch === 'n' ? '\n' : '\\'));
}

/** The lines of a catalog (`<key> <escaped value>`, sorted by key), for tools that diff or merge them. */
export function catalogToText(entries: Catalog): string {
  return [...entries.keys()]
    .sort((a, b) => (a < b ? -1 : Number(a > b)))
    .map((key) => `${key} ${escapeValue(entries.get(key) as string)}`)
    .join('\n');
}

/** Parses the text of a catalog; a line without a value is skipped. */
export function parseCatalog(text: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const line of text.split('\n')) {
    const space = line.indexOf(' ');
    if (space <= 0) continue;
    entries.set(line.slice(0, space), unescapeValue(line.slice(space + 1)));
  }
  return entries;
}

/** The TypeScript module that holds a catalog: `export default` a template literal of its lines. */
export function catalogToModule(entries: Catalog, header: string): string {
  const body = catalogToText(entries).replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  return `${header}\nexport default \`${body}\n\`;\n`;
}

// ─────────────────────────────────────────────────────────────────────────
// Applying a catalog to a tree
// ─────────────────────────────────────────────────────────────────────────

const hashCache = new Map<string, string>();

function cachedHash(text: string): string {
  let hash = hashCache.get(text);
  if (hash === undefined) {
    hash = hashText(text);
    hashCache.set(text, hash);
  }
  return hash;
}

/** A plural group as the catalog has it, limited to the language's `wanted` categories; English's when it has no `other`. */
function applyPlural(node: Parameters<typeof pluralKey>[0], catalog: Catalog, wanted: ReadonlySet<string>): unknown {
  const key = pluralKey(node);
  const out: Record<string, string> = {};
  for (const category of PLURAL_ORDER) {
    if (!wanted.has(category)) continue;
    const text = catalog.get(`${key}.${category}`);
    if (text !== undefined) out[category] = text;
  }
  return out.other === undefined ? node : out;
}

/**
 * `base` (the English tree) with every string the catalog translates replaced:
 * the same shape, arrays and plural groups kept. A string with no entry stays
 * as it is, so the result is always complete.
 *
 * A plural group becomes the categories the catalog has for it, restricted to
 * `categories` (the language's own); without an `other` entry it stays English.
 */
export function applyCatalog<T>(base: T, catalog: Catalog, categories: readonly string[]): T {
  const wanted = new Set(categories);
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') return catalog.get(cachedHash(node)) ?? node;
    if (Array.isArray(node)) return node.map(walk);
    if (isPluralForms(node)) return applyPlural(node, catalog, wanted);
    if (isTree(node)) {
      const out: Tree = {};
      for (const [name, value] of Object.entries(node)) out[name] = walk(value);
      return out;
    }
    return node;
  };
  return walk(base) as T;
}

/** The English strings of a tree that need translating: its plain strings and its plural groups (as `{ key, forms }`). */
export interface Units {
  strings: Set<string>;
  plurals: Map<string, Partial<Record<PluralCategory, string>>>;
}

function emptyUnits(): Units {
  return { strings: new Set(), plurals: new Map() };
}

/** Collects the strings and plural groups of `tree` into `into`. */
export function collectUnits(tree: unknown, into: Units = emptyUnits()): Units {
  const walk = (node: unknown): void => {
    if (typeof node === 'string') into.strings.add(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (isPluralForms(node)) into.plurals.set(pluralKey(node), node);
    else if (isTree(node)) Object.values(node).forEach(walk);
  };
  walk(tree);
  return into;
}
