/**
 * Finds the English API error messages in the Rust sources, for
 * `scripts/rust-i18n.ts`.
 *
 * The server answers `{ error: { code, message } }` with the message written
 * in English at the call site. `weldsuite-i18n` translates it on the way out,
 * keyed by the English text (a gettext msgid), so the call sites stay as they
 * are. This module lists the msgids so a new message cannot be missed:
 *
 * - `exact`: a string literal given to `ApiError::bad_request(..)`,
 *   `conflict`, `unavailable`, `payment_required(code, ..)`,
 *   `ApiError::new(status, code, ..)`, `.with_message(..)` or WeldChat's
 *   `PostError::bad_request(..)` / `forbidden(..)`, and the default
 *   texts of the other constructors (`crates/kit/src/response.rs`).
 * - `patterns`: a `format!("..{}..", x)` message. Its placeholders become
 *   `{0}`, `{1}`, ... in the msgid. At run time the message is matched against
 *   the pattern and the captured values are put into the translation; a
 *   captured value that is itself a msgid (an entity name) is translated too.
 * - `entities`: the first argument of `ApiError::not_found("Ad account", id)`,
 *   which the constructor turns into `{0} not found` / `{0} with ID '{1}' not
 *   found` (those two patterns are always listed).
 * - `dynamic`: a message that is a variable or an expression. It stays
 *   English; the count and the places are reported.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

export interface ExtractedMessages {
  exact: string[];
  patterns: string[];
  entities: string[];
  /** `file:line` of each message that cannot be listed. */
  dynamic: string[];
}

/** The two messages `ApiError::not_found` builds, as patterns. */
export const NOT_FOUND_PATTERNS = ["{0} not found", "{0} with ID '{1}' not found"];

const ROOTS = ['crates', 'modules', 'bins'];
const KIT_RESPONSE = 'crates/kit/src/response.rs';

/** Code-unit order: what `sort()` gives strings, the same on every machine. */
export function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/**
 * A folder that is a Cargo workspace of its own (the MCP server's run_code
 * guest, `crates/codemode/guest`) isn't the server: its text never reaches an
 * API error.
 */
function isOwnWorkspace(dir: string): boolean {
  const manifest = path.join(dir, 'Cargo.toml');
  return existsSync(manifest) && /^\[workspace\]/m.test(readFileSync(manifest, 'utf8'));
}

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'target' || name === 'node_modules' || name === 'tests' || name === 'fixtures') continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (!isOwnWorkspace(full)) walk(full, out);
    } else if (name.endsWith('.rs') && !/(^|_)tests?\.rs$|^db_tests\.rs$|^fake\.rs$/.test(name)) out.push(full);
  }
}

/** Source before the file's `#[cfg(test)]` module: tests assert on messages, they are not messages. */
function productionPart(src: string): string {
  const at = src.search(/^#\[cfg\(test\)\]/m);
  return at < 0 ? src : src.slice(0, at);
}

const OPENING = new Set(['(', '[', '{']);
const CLOSING = new Set([')', ']', '}']);

function endOfString(src: string, start: number): number {
  for (let i = start + 1; i < src.length; i++) {
    if (src[i] === '\\') i++;
    else if (src[i] === '"') return i;
  }
  return src.length;
}

/** Whether a raw string (`r"…"`, `r#"…"#`) starts at `i`, rather than an identifier that ends in `r`. */
function isRawString(src: string, i: number): boolean {
  return /^r#*"/.test(src.slice(i, i + 12)) && !/\w/.test(src[i - 1] ?? ' ');
}

function endOfRawString(src: string, start: number): number {
  const hashes = /^r(#*)"/.exec(src.slice(start, start + 12))?.[1] ?? '';
  const close = `"${hashes}`;
  const at = src.indexOf(close, start + 2 + hashes.length);
  return at < 0 ? src.length : at + close.length - 1;
}

/** The end of a char literal at `start`; `start` itself for a lifetime (`'a`). */
function endOfChar(src: string, start: number): number {
  const m = /^'(?:\\.[^']*|[^\\'])'/.exec(src.slice(start, start + 12));
  return m ? start + m[0].length - 1 : start;
}

function endOfLine(src: string, start: number): number {
  const at = src.indexOf('\n', start);
  return at < 0 ? src.length : at;
}

/**
 * The last index of the string, raw string, char literal or line comment that
 * starts at `i`, or `i` itself when none does: either way `+ 1` moves on.
 */
function skipToken(src: string, i: number): number {
  const c = src[i];
  if (c === '"') return endOfString(src, i);
  if (c === "'") return endOfChar(src, i);
  if (c === '/' && src[i + 1] === '/') return endOfLine(src, i);
  return isRawString(src, i) ? endOfRawString(src, i) : i;
}

/** Matching `)` for the `(` at `open`, skipping strings, raw strings, chars and comments. */
function matchingParen(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i = skipToken(src, i) + 1) {
    const c = src[i] ?? '';
    if (OPENING.has(c)) {
      depth++;
    } else if (CLOSING.has(c)) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Top-level comma split of an argument list. */
function splitArgs(args: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < args.length; i = skipToken(args, i) + 1) {
    const c = args[i] ?? '';
    if (OPENING.has(c)) depth++;
    else if (CLOSING.has(c)) depth--;
    else if (c === ',' && depth === 0) {
      parts.push(args.slice(from, i));
      from = i + 1;
    }
  }
  const last = args.slice(from);
  if (last.trim()) parts.push(last);
  return parts.map((p) => p.trim());
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '0': '\0' };
/** An escape: `\u{…}`, `\xNN`, a line continuation (the newline and the indentation after it) or one character. */
const ESCAPE = /\\(u\{[0-9a-fA-F_]+\}|x[0-9a-fA-F]{2}|[\n\r]\s*|[\s\S])/g;

/** What an escape (after its backslash) stands for; null for a `\u` Rust rejects. */
function unescapeOne(seq: string): string | null {
  if (seq.startsWith('u{')) return String.fromCodePoint(Number.parseInt(seq.slice(2, -1).replaceAll('_', ''), 16));
  if (seq.length === 3 && seq.startsWith('x')) return String.fromCodePoint(Number.parseInt(seq.slice(1), 16));
  if (seq === 'u') return null;
  if (seq.startsWith('\n') || seq.startsWith('\r')) return '';
  return ESCAPES[seq] ?? seq;
}

/** The value of a Rust string literal `"..."` or `r#"..."#`, or null when `text` is not exactly one. */
export function literal(text: string): string | null {
  const t = text.trim();
  const raw = /^r(#*)"([\s\S]*)"\1$/.exec(t);
  if (raw) return raw[2] ?? null;
  if (!t.startsWith('"') || endOfString(t, 0) !== t.length - 1) return null;
  let valid = true;
  const value = t.slice(1, -1).replace(ESCAPE, (_, seq: string) => {
    const char = unescapeOne(seq);
    if (char === null) valid = false;
    return char ?? '';
  });
  return valid ? value : null;
}

/** Strip a trailing `.into()`, `.to_owned()`, `.to_string()`, a leading `&`. */
function bare(arg: string): string {
  let t = arg.trim();
  for (;;) {
    const next = t.replace(/\.(?:into|to_owned|to_string)\(\)$/, '').replace(/^&/, '').trim();
    if (next === t) return t;
    t = next;
  }
}

/** `{{`, `}}`, or a `{…}` placeholder (without its `}` when it never closes). */
const FORMAT_PART = /\{\{|\}\}|\{[^}]*\}?/g;

/** A `format!` template with its placeholders numbered `{0}`, `{1}`, ..., or null when one never closes. */
function numberPlaceholders(template: string): string | null {
  let count = 0;
  let valid = true;
  const out = template.replace(FORMAT_PART, (part) => {
    if (part === '{{' || part === '}}') return part;
    if (!part.endsWith('}')) valid = false;
    const hole = `{${count}}`;
    count += 1;
    return hole;
  });
  return valid ? out : null;
}

/** `format!("a {} b {x:?}", ...)` as a msgid `a {0} b {1}`, or null. */
function formatPattern(arg: string): string | null {
  if (!arg.startsWith('format!(')) return null;
  const inner = arg.slice('format!'.length);
  const close = matchingParen(inner, 0);
  if (close < 0) return null;
  const first = splitArgs(inner.slice(1, close))[0];
  const template = first === undefined ? null : literal(first);
  return template === null ? null : numberPlaceholders(template);
}

type Kind = 'message' | 'entity';

const CALLS: Array<{ re: RegExp; arg: number; kind: Kind }> = [
  { re: /ApiError::(?:bad_request|conflict|unavailable)\(/g, arg: 0, kind: 'message' },
  // WeldChat's send checks, which the chat module and the public API answer with.
  { re: /PostError::(?:bad_request|forbidden)\(/g, arg: 0, kind: 'message' },
  { re: /ApiError::payment_required\(/g, arg: 1, kind: 'message' },
  { re: /ApiError::new\(/g, arg: 2, kind: 'message' },
  { re: /\.with_message\(/g, arg: 0, kind: 'message' },
  { re: /ApiError::not_found\(/g, arg: 0, kind: 'entity' },
];

/** The defaults the other `ApiError` constructors carry (`crates/kit/src/response.rs`). */
function kitDefaults(rustDir: string): string[] {
  const src = readFileSync(path.join(rustDir, KIT_RESPONSE), 'utf8').replaceAll('\r\n', '\n');
  const out: string[] = [];
  const body = productionPart(src);
  const re = /Self::new\(/g;
  for (let m = re.exec(body); m; m = re.exec(body)) {
    const open = m.index + m[0].length - 1;
    const close = matchingParen(body, open);
    const third = splitArgs(body.slice(open + 1, close))[2];
    const text = third === undefined ? null : literal(bare(third));
    if (text !== null) out.push(text);
  }
  // `insufficient_credits` and `workspace_moving` pass a multi-line literal as the third argument too.
  return out;
}

interface Source {
  rel: string;
  crate: string;
  src: string;
}

interface Found {
  exact: Set<string>;
  patterns: Set<string>;
  entities: Set<string>;
}

interface Context {
  found: Found;
  sources: Source[];
  /** Per crate, its `const NAME: &str` values. */
  constants: Map<string, Map<string, string>>;
}

const FN_RE = /fn\s+(\w+)\s*(?:<[^>]*>)?\(/g;

/** `const NAME: &str = ` (or `&'static str`), up to where the value starts. */
const CONST_STR = /\bconst\s+([A-Z][A-Z0-9_]*)\s*:\s*&(?:'static\s+)?str\s*=\s*/g;

/** The last index of the string or raw string literal that starts at `i`, or -1. */
function endOfStringLiteral(src: string, i: number): number {
  if (src[i] === '"') return endOfString(src, i);
  return isRawString(src, i) ? endOfRawString(src, i) : -1;
}

/** Whether only whitespace comes between `at` and a `;`. */
function semicolonAt(src: string, at: number): boolean {
  const re = /\s*;/y;
  re.lastIndex = at;
  return re.test(src);
}

/** The `const NAME: &str = "..";` of one file, as name and value. */
function stringConstants(src: string): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const re = new RegExp(CONST_STR.source, 'g');
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const start = m.index + m[0].length;
    const end = endOfStringLiteral(src, start);
    if (end < 0 || !semicolonAt(src, end + 1)) continue;
    const value = literal(src.slice(start, end + 1));
    if (value !== null) out.push([m[1] ?? '', value]);
    re.lastIndex = end + 1;
  }
  return out;
}

/** The `const NAME: &str = "..";` of each crate. */
function constantsOf(sources: Source[]): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  for (const s of sources) {
    const map = out.get(s.crate) ?? new Map<string, string>();
    out.set(s.crate, map);
    for (const [name, value] of stringConstants(s.src)) map.set(name, value);
  }
  return out;
}

/** The function the offset is in: its name and parameter names. */
function enclosingFn(src: string, at: number): { name: string; params: string[] } | null {
  let best: { name: string; params: string[] } | null = null;
  FN_RE.lastIndex = 0;
  for (let m = FN_RE.exec(src); m && m.index < at; m = FN_RE.exec(src)) {
    const open = m.index + m[0].length - 1;
    const close = matchingParen(src, open);
    if (close < 0) continue;
    const params = splitArgs(src.slice(open + 1, close)).map((p) => /^(?:mut\s+)?(\w+)\s*:/.exec(p.trim())?.[1] ?? (/\bself\b/.test(p) ? 'self' : ''));
    best = { name: m[1] ?? '', params };
  }
  return best;
}

interface Call {
  source: Source;
  at: number;
  args: string[];
}

/** Every call of `name(..)` in the crate, with its arguments; not its definition. */
function callsTo(sources: Source[], crate: string, name: string): Call[] {
  const calls: Call[] = [];
  const re = new RegExp(`(?<!\\w)${name}\\(`, 'g');
  for (const source of sources.filter((s) => s.crate === crate)) {
    for (let m = re.exec(source.src); m; m = re.exec(source.src)) {
      if (/\bfn\s+$/.test(source.src.slice(Math.max(0, m.index - 4), m.index))) continue;
      const open = m.index + m[0].length - 1;
      const close = matchingParen(source.src, open);
      if (close >= 0) calls.push({ source, at: m.index, args: splitArgs(source.src.slice(open + 1, close)) });
    }
  }
  return calls;
}

function addText(found: Found, kind: Kind, text: string): void {
  (kind === 'entity' ? found.entities : found.exact).add(text);
}

/** Add what `expr` evaluates to; false when it cannot be listed. */
function collect(ctx: Context, expr: string, kind: Kind, source: Source, at: number, depth: number): boolean {
  const value = bare(expr);
  const plain = literal(value);
  if (plain !== null) {
    if (plain !== '') addText(ctx.found, kind, plain);
    return true;
  }
  const pattern = kind === 'message' ? formatPattern(value) : null;
  if (pattern !== null) {
    ctx.found.patterns.add(pattern);
    return true;
  }
  const constant = /^[A-Z][A-Z0-9_]*$/.test(value) ? ctx.constants.get(source.crate)?.get(value) : undefined;
  if (constant !== undefined) {
    addText(ctx.found, kind, constant);
    return true;
  }
  return depth < 2 && collectFromCallers(ctx, value, kind, source, at, depth);
}

/**
 * `value` is a parameter of the function it is used in: add what every caller
 * in the crate passes for it. False when there is no caller or one of them
 * cannot be listed.
 */
function collectFromCallers(ctx: Context, value: string, kind: Kind, source: Source, at: number, depth: number): boolean {
  if (!/^[a-z_][a-z0-9_]*$/.test(value)) return false;
  const fn = enclosingFn(source.src, at);
  const index = fn ? fn.params.indexOf(value) : -1;
  if (!fn || index < 0) return false;
  const position = index - (fn.params[0] === 'self' ? 1 : 0);
  let any = false;
  let complete = true;
  for (const call of callsTo(ctx.sources, source.crate, fn.name)) {
    const arg = call.args[position];
    if (arg === undefined) continue;
    any = true;
    if (!collect(ctx, arg, kind, call.source, call.at, depth + 1)) complete = false;
  }
  return any && complete;
}

/** The `ApiError` calls of a file, each with the argument that carries its text. */
function apiErrorCalls(source: Source): Array<{ at: number; arg: string; kind: Kind }> {
  const out: Array<{ at: number; arg: string; kind: Kind }> = [];
  for (const call of CALLS) {
    call.re.lastIndex = 0;
    for (let m = call.re.exec(source.src); m; m = call.re.exec(source.src)) {
      const open = m.index + m[0].length - 1;
      const close = matchingParen(source.src, open);
      const arg = close < 0 ? undefined : splitArgs(source.src.slice(open + 1, close))[call.arg];
      if (arg !== undefined) out.push({ at: m.index, arg, kind: call.kind });
    }
  }
  return out;
}

function readSources(rustDir: string): Source[] {
  const files: string[] = [];
  for (const root of ROOTS) walk(path.join(rustDir, root), files);
  files.sort(byCodeUnit);
  return files.map((file) => {
    const rel = path.relative(rustDir, file).replaceAll('\\', '/');
    return {
      rel,
      crate: rel.split('/').slice(0, 2).join('/'),
      src: productionPart(readFileSync(file, 'utf8').replaceAll('\r\n', '\n')),
    };
  });
}

export function extractMessages(rustDir: string): ExtractedMessages {
  const sources = readSources(rustDir);
  const ctx: Context = {
    found: {
      exact: new Set<string>(kitDefaults(rustDir)),
      patterns: new Set<string>(NOT_FOUND_PATTERNS),
      entities: new Set<string>(),
    },
    sources,
    constants: constantsOf(sources),
  };
  const dynamic: string[] = [];
  for (const source of sources) {
    if (source.rel === KIT_RESPONSE) continue;
    for (const call of apiErrorCalls(source)) {
      if (!collect(ctx, call.arg, call.kind, source, call.at, 0)) {
        dynamic.push(`${source.rel}:${source.src.slice(0, call.at).split('\n').length}`);
      }
    }
  }
  const sorted = (set: Set<string>) => [...set].sort(byCodeUnit);
  return { exact: sorted(ctx.found.exact), patterns: sorted(ctx.found.patterns), entities: sorted(ctx.found.entities), dynamic };
}
