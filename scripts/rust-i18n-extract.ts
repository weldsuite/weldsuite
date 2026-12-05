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
 *   `ApiError::new(status, code, ..)` or `.with_message(..)`, and the default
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
import { readFileSync, readdirSync, statSync } from 'node:fs';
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

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name === 'target' || name === 'node_modules' || name === 'tests' || name === 'fixtures') continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith('.rs') && !/(^|_)tests?\.rs$|^db_tests\.rs$|^fake\.rs$/.test(name)) out.push(full);
  }
}

/** Source before the file's `#[cfg(test)]` module: tests assert on messages, they are not messages. */
function productionPart(src: string): string {
  const at = src.search(/^#\[cfg\(test\)\]/m);
  return at < 0 ? src : src.slice(0, at);
}

/** Matching `)` for the `(` at `open`, skipping strings, raw strings, chars and comments. */
function matchingParen(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"') {
      i = endOfString(src, i);
    } else if (c === 'r' && /^r#*"/.test(src.slice(i, i + 12)) && !/[A-Za-z0-9_]/.test(src[i - 1] ?? ' ')) {
      i = endOfRawString(src, i);
    } else if (c === "'" ) {
      const m = /^'(?:\\.[^']*|[^\\'])'/.exec(src.slice(i, i + 12));
      if (m) i += m[0].length - 1;
    } else if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
    } else if (c === '(' || c === '[' || c === '{') {
      depth++;
    } else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function endOfString(src: string, start: number): number {
  for (let i = start + 1; i < src.length; i++) {
    if (src[i] === '\\') i++;
    else if (src[i] === '"') return i;
  }
  return src.length;
}

function endOfRawString(src: string, start: number): number {
  const hashes = /^r(#*)"/.exec(src.slice(start, start + 12))?.[1] ?? '';
  const close = `"${hashes}`;
  const at = src.indexOf(close, start + 2 + hashes.length);
  return at < 0 ? src.length : at + close.length - 1;
}

/** Top-level comma split of an argument list. */
function splitArgs(args: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < args.length; i++) {
    const c = args[i];
    if (c === '"') i = endOfString(args, i);
    else if (c === 'r' && /^r#*"/.test(args.slice(i, i + 12)) && !/[A-Za-z0-9_]/.test(args[i - 1] ?? ' ')) {
      i = endOfRawString(args, i);
    } else if (c === "'") {
      const m = /^'(?:\\.[^']*|[^\\'])'/.exec(args.slice(i, i + 12));
      if (m) i += m[0].length - 1;
    } else if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === ',' && depth === 0) {
      parts.push(args.slice(from, i));
      from = i + 1;
    }
  }
  const last = args.slice(from);
  if (last.trim()) parts.push(last);
  return parts.map((p) => p.trim());
}

/** The value of a Rust string literal `"..."` or `r#"..."#`, or null when `text` is not exactly one. */
export function literal(text: string): string | null {
  const t = text.trim();
  const raw = /^r(#*)"([\s\S]*)"\1$/.exec(t);
  if (raw) return raw[2] ?? null;
  if (!t.startsWith('"') || endOfString(t, 0) !== t.length - 1) return null;
  const body = t.slice(1, -1);
  let out = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = body[++i];
    if (n === 'n') out += '\n';
    else if (n === 't') out += '\t';
    else if (n === 'r') out += '\r';
    else if (n === '0') out += '\0';
    else if (n === '\n' || n === '\r') {
      while (i + 1 < body.length && /\s/.test(body[i + 1] ?? '')) i++;
    } else if (n === 'u') {
      const m = /^\{([0-9a-fA-F_]+)\}/.exec(body.slice(i + 1));
      if (!m) return null;
      out += String.fromCodePoint(parseInt((m[1] ?? '').replace(/_/g, ''), 16));
      i += m[0].length;
    } else if (n === 'x') {
      out += String.fromCharCode(parseInt(body.slice(i + 1, i + 3), 16));
      i += 2;
    } else out += n ?? '';
  }
  return out;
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

/** `format!("a {} b {x:?}", ...)` as a msgid `a {0} b {1}`, or null. */
function formatPattern(arg: string): string | null {
  const m = /^format!\(/.exec(arg);
  if (!m) return null;
  const inner = arg.slice(m[0].length - 1);
  const close = matchingParen(inner, 0);
  if (close < 0) return null;
  const first = splitArgs(inner.slice(1, close))[0];
  if (first === undefined) return null;
  const template = literal(first);
  if (template === null) return null;
  let n = 0;
  let out = '';
  for (let i = 0; i < template.length; i++) {
    const c = template[i];
    if (c === '{' && template[i + 1] === '{') {
      out += '{{';
      i++;
    } else if (c === '}' && template[i + 1] === '}') {
      out += '}}';
      i++;
    } else if (c === '{') {
      const end = template.indexOf('}', i);
      if (end < 0) return null;
      out += `{${n++}}`;
      i = end;
    } else out += c;
  }
  return out.replace(/\{\{/g, '\u0001').replace(/\}\}/g, '\u0002').replace(/\u0001/g, '{{').replace(/\u0002/g, '}}');
}

const CALLS: Array<{ re: RegExp; arg: number; kind: 'message' | 'entity' }> = [
  { re: /ApiError::(?:bad_request|conflict|unavailable)\(/g, arg: 0, kind: 'message' },
  { re: /ApiError::payment_required\(/g, arg: 1, kind: 'message' },
  { re: /ApiError::new\(/g, arg: 2, kind: 'message' },
  { re: /\.with_message\(/g, arg: 0, kind: 'message' },
  { re: /ApiError::not_found\(/g, arg: 0, kind: 'entity' },
];

/** The defaults the other `ApiError` constructors carry (`crates/kit/src/response.rs`). */
function kitDefaults(rustDir: string): string[] {
  const src = readFileSync(path.join(rustDir, 'crates/kit/src/response.rs'), 'utf8').replace(/\r\n/g, '\n');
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

const FN_RE = /fn\s+(\w+)\s*(?:<[^>]*>)?\(/g;

/** The `const NAME: &str = "..";` of each crate. */
function constantsOf(sources: Source[]): Map<string, Map<string, string>> {
  const out = new Map<string, Map<string, string>>();
  const re = /\bconst\s+([A-Z][A-Z0-9_]*)\s*:\s*&(?:'static\s+)?str\s*=\s*((?:r#*"[\s\S]*?"#*|"(?:\\[\s\S]|[^"\\])*"))\s*;/g;
  for (const s of sources) {
    const map = out.get(s.crate) ?? new Map<string, string>();
    out.set(s.crate, map);
    for (let m = re.exec(s.src); m; m = re.exec(s.src)) {
      const value = literal(m[2] ?? '');
      if (value !== null) map.set(m[1] ?? '', value);
    }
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

export function extractMessages(rustDir: string): ExtractedMessages {
  const found: Found = {
    exact: new Set<string>(kitDefaults(rustDir)),
    patterns: new Set<string>(NOT_FOUND_PATTERNS),
    entities: new Set<string>(),
  };
  const dynamic: string[] = [];

  const files: string[] = [];
  for (const root of ROOTS) walk(path.join(rustDir, root), files);
  files.sort();
  const sources: Source[] = files.map((file) => {
    const rel = path.relative(rustDir, file).replace(/\\/g, '/');
    return {
      rel,
      crate: rel.split('/').slice(0, 2).join('/'),
      src: productionPart(readFileSync(file, 'utf8').replace(/\r\n/g, '\n')),
    };
  });
  const constants = constantsOf(sources);

  /** Add what `expr` evaluates to; false when it cannot be listed. */
  const collect = (expr: string, kind: 'message' | 'entity', source: Source, at: number, depth: number): boolean => {
    const value = bare(expr);
    const plain = literal(value);
    if (plain === '') return true;
    if (plain !== null) {
      (kind === 'entity' ? found.entities : found.exact).add(plain);
      return true;
    }
    if (kind === 'message') {
      const pattern = formatPattern(value);
      if (pattern !== null) {
        found.patterns.add(pattern);
        return true;
      }
    }
    const constant = /^[A-Z][A-Z0-9_]*$/.test(value) ? constants.get(source.crate)?.get(value) : undefined;
    if (constant !== undefined) {
      (kind === 'entity' ? found.entities : found.exact).add(constant);
      return true;
    }
    if (depth < 2 && /^[a-z_][a-z0-9_]*$/.test(value)) {
      const fn = enclosingFn(source.src, at);
      const index = fn ? fn.params.indexOf(value) : -1;
      if (fn && index >= 0) {
        const offset = fn.params[0] === 'self' ? 1 : 0;
        const callRe = new RegExp(`(?<![\\w])${fn.name}\\(`, 'g');
        let any = false;
        let complete = true;
        for (const other of sources.filter((s) => s.crate === source.crate)) {
          callRe.lastIndex = 0;
          for (let m = callRe.exec(other.src); m; m = callRe.exec(other.src)) {
            if (/\bfn\s+$/.test(other.src.slice(Math.max(0, m.index - 4), m.index))) continue;
            const open = m.index + m[0].length - 1;
            const close = matchingParen(other.src, open);
            if (close < 0) continue;
            const arg = splitArgs(other.src.slice(open + 1, close))[index - offset];
            if (arg === undefined) continue;
            any = true;
            if (!collect(arg, kind, other, m.index, depth + 1)) complete = false;
          }
        }
        return any && complete;
      }
    }
    return false;
  };

  for (const source of sources) {
    if (source.rel === 'crates/kit/src/response.rs') continue;
    for (const call of CALLS) {
      call.re.lastIndex = 0;
      for (let m = call.re.exec(source.src); m; m = call.re.exec(source.src)) {
        const open = m.index + m[0].length - 1;
        const close = matchingParen(source.src, open);
        if (close < 0) continue;
        const arg = splitArgs(source.src.slice(open + 1, close))[call.arg];
        if (arg === undefined) continue;
        if (!collect(arg, call.kind, source, m.index, 0)) {
          dynamic.push(`${source.rel}:${source.src.slice(0, m.index).split('\n').length}`);
        }
      }
    }
  }
  const sorted = (set: Set<string>) => [...set].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return { exact: sorted(found.exact), patterns: sorted(found.patterns), entities: sorted(found.entities), dynamic };
}
