/**
 * Renders a WeldChat message body to React nodes: `<@…>` mention chips,
 * auto-linked URLs, `code` spans and inline emphasis.
 *
 *   **bold**  *italic*  _italic_  __underline__  ~~strike~~  `code`
 *
 * Emphasis follows the CommonMark delimiter-run rules (runs nest, e.g.
 * `***both***`, `**a *b* c**`), with two classes of marker:
 *  - `**` (any run of 2+ asterisks) and `~~` are unambiguous: they open when
 *    followed by a non-space and close when preceded by one, whatever the
 *    neighbouring characters are (`**done**🎉`, `**foo**bar`, `**Note:**text`).
 *  - single `*`, `_` and `__` use the stricter word-boundary rule, so they
 *    never trigger inside words (`2*3*4`, `snake_case_name`).
 *
 * `__word__` underlines a single word too, except a dunder name stuck to code
 * (`self.__dict__`, `__init__()`, `__init__.py`), which stays as typed.
 *
 * Everything that is not a recognised token is emitted as a plain React string,
 * so message text can never inject markup. Links are limited to http(s).
 * Parsing is linear in the message length; very long messages skip emphasis.
 */

import { Fragment, type ReactNode } from 'react';
import { parseChatTokens } from './render-tokens';
import { EntityMentionChip } from '../components/entity-mention-chip';

/** Stands in for an already-rendered node (mention chip) inside the flat text. */
const ATOM = '';

/** Above this many characters a message is rendered without emphasis parsing. */
export const MAX_EMPHASIS_CHARS = 20_000;
/** URLs longer than this are left as text (also bounds the trimming work). */
const MAX_URL_CHARS = 2048;

type EmphasisChar = '*' | '_' | '~';
type WrapKind = 'strong' | 'em' | 'underline' | 'strike';

interface DelimTok {
  t: 'delim';
  ch: EmphasisChar;
  n: number;
  open: boolean;
  close: boolean;
  /** Stuck to code: after a `.` (`self.__`), or before `(` or `.ext` (`__()`, `__.py`). */
  codeBefore: boolean;
  codeAfter: boolean;
}
/** An already-rendered piece (mention chip, link, code span) plus its plain-text form. */
interface Atom {
  node: ReactNode;
  text: string;
}

type Tok =
  | { t: 'text'; v: string }
  | ({ t: 'atom' } & Atom)
  | DelimTok
  | { t: 'wrap'; kind: WrapKind; children: Tok[] };

const isSpace = (c: string | undefined): boolean => c === undefined || /\s/u.test(c);
const isPunct = (c: string | undefined): boolean => c !== undefined && /[\p{P}\p{S}]/u.test(c);

/** The code point ending just before `index` (so an astral emoji is one character). */
function charBefore(s: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const last = s.charCodeAt(index - 1);
  if (last >= 0xdc00 && last <= 0xdfff && index >= 2) {
    const lead = s.charCodeAt(index - 2);
    if (lead >= 0xd800 && lead <= 0xdbff) return s.slice(index - 2, index);
  }
  return s[index - 1];
}

/** The code point starting at `index`. */
function charAfter(s: string, index: number): string | undefined {
  if (index >= s.length) return undefined;
  return String.fromCodePoint(s.codePointAt(index) as number);
}

/** Whether a delimiter run `s[index, index + n)` can open and/or close emphasis. */
function classifyRun(s: string, index: number, n: number, ch: EmphasisChar): { open: boolean; close: boolean } {
  const prev = charBefore(s, index);
  const next = charAfter(s, index + n);
  const prevSpace = isSpace(prev);
  const nextSpace = isSpace(next);

  if ((ch === '*' && n >= 2) || ch === '~') {
    return { open: !nextSpace, close: !prevSpace };
  }

  const prevPunct = isPunct(prev);
  const nextPunct = isPunct(next);
  const leftFlanking = !nextSpace && (!nextPunct || prevSpace || prevPunct);
  const rightFlanking = !prevSpace && (!prevPunct || nextSpace || nextPunct);
  // Intraword runs (flanking on both sides, no punctuation) open and close nothing.
  return {
    open: leftFlanking && (!rightFlanking || prevPunct),
    close: rightFlanking && (!leftFlanking || nextPunct),
  };
}

// Sticky: matched in place at `lastIndex`, never by slicing the message.
const URL_AT = new RegExp(`https?://[^\\s${ATOM}<>\`]{1,${MAX_URL_CHARS + 1}}`, 'iy');

function countChar(s: string, ch: string): number {
  return s.split(ch).length - 1;
}

/** Drops trailing sentence punctuation / emphasis markers and unbalanced closers from a URL. */
function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const last = url.at(-1);
    if (last === undefined) return url;
    if (/[.,;:!?'"*_~]/.test(last)) {
      url = url.slice(0, -1);
    } else if (
      (last === ')' && countChar(url, '(') < countChar(url, ')')) ||
      (last === ']' && countChar(url, '[') < countChar(url, ']')) ||
      (last === '}' && countChar(url, '{') < countChar(url, '}'))
    ) {
      url = url.slice(0, -1);
    } else {
      return url;
    }
  }
}

/** A URL needs something after `scheme://` to be worth linking. */
function isLinkable(url: string): boolean {
  return /^https?:\/\/[^\s/?#]+/i.test(url);
}

/**
 * What a linkified URL opens: the URL parser's form of it, and only an http(s)
 * one, checked at the link itself rather than trusted to the regex that found
 * it. Null when the URL is not worth linking or does not parse.
 */
function linkHref(url: string): string | null {
  if (!isLinkable(url)) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/** The run of `n` × `ch` at `i` as a delimiter, with whether it is stuck to code. */
function delimToken(flat: string, i: number, n: number, ch: EmphasisChar): DelimTok {
  const { open, close } = classifyRun(flat, i, n, ch);
  const next = flat[i + n];
  return {
    t: 'delim',
    ch,
    n,
    open,
    close,
    codeBefore: flat[i - 1] === '.',
    codeAfter: next === '(' || (next === '.' && /[A-Za-z0-9]/.test(flat[i + n + 1] ?? '')),
  };
}

const isEmphasisChar = (c: string): c is EmphasisChar => c === '*' || c === '_' || c === '~';

/** What the lexer read at a position: a token, or text that stays plain; `end` is where it stopped. */
type Lexed = { tok: Tok; end: number } | { text: string; end: number };

/** Which atoms the lexer has used so far (mention chips come in order). */
interface AtomCursor {
  atoms: Atom[];
  next: number;
}

/** A `code` span opening at `i` (the backtick), or null when it does not close on the same line. */
function lexCodeSpan(flat: string, i: number, cursor: AtomCursor): Lexed | null {
  const end = flat.indexOf('`', i + 1);
  if (end <= i + 1 || flat.slice(i + 1, end).includes('\n')) return null;
  const kids: ReactNode[] = [];
  let codeText = '';
  const parts = flat.slice(i + 1, end).split(ATOM);
  parts.forEach((part, k) => {
    if (part) kids.push(part);
    codeText += part;
    if (k < parts.length - 1) {
      const atom = cursor.atoms[cursor.next++];
      kids.push(atom.node);
      codeText += atom.text;
    }
  });
  return {
    tok: {
      t: 'atom',
      node: (
        <code className="rounded-[0.25rem] border border-border/70 bg-muted px-[0.25em] py-[0.05em] font-mono text-[0.9em]">
          {kids}
        </code>
      ),
      text: codeText,
    },
    end: end + 1,
  };
}

/** An http(s) link starting at `i`, or null when there is none worth linking there. */
function lexUrl(flat: string, i: number): Lexed | null {
  if (i > 0 && /[A-Za-z0-9]/.test(flat[i - 1])) return null;
  URL_AT.lastIndex = i;
  const match = URL_AT.exec(flat);
  if (!match || match[0].length > MAX_URL_CHARS) return null;
  const url = trimUrl(match[0]);
  const href = linkHref(url);
  if (!href) return null;
  return {
    tok: {
      t: 'atom',
      node: (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary underline underline-offset-2 break-all"
          onClick={(e) => e.stopPropagation()}
        >
          {url}
        </a>
      ),
      text: url,
    },
    end: i + url.length,
  };
}

/** A run of `ch` at `i`: a delimiter when emphasis can use a run that long, plain text otherwise. */
function lexDelims(flat: string, i: number, ch: EmphasisChar): Lexed {
  let n = 1;
  while (flat[i + n] === ch) n++;
  // `_`: 1 (italic) or 2 (underline); `~`: exactly 2 (strike); `*`: any run.
  const supported = ch === '*' || (ch === '_' && n <= 2) || (ch === '~' && n === 2);
  return supported ? { tok: delimToken(flat, i, n, ch), end: i + n } : { text: ch.repeat(n), end: i + n };
}

/** What starts at `i`, or null for a character that is just text. */
function lexAt(flat: string, i: number, cursor: AtomCursor, emphasis: boolean): Lexed | null {
  const ch = flat[i];
  if (ch === ATOM) return { tok: { t: 'atom', ...cursor.atoms[cursor.next++] }, end: i + 1 };
  if (ch === 'h' || ch === 'H') return lexUrl(flat, i);
  if (!emphasis) return null;
  if (ch === '`') return lexCodeSpan(flat, i, cursor);
  return isEmphasisChar(ch) ? lexDelims(flat, i, ch) : null;
}

function lex(flat: string, atoms: Atom[], emphasis: boolean): Tok[] {
  const toks: Tok[] = [];
  const cursor: AtomCursor = { atoms, next: 0 };
  let buf = '';
  let i = 0;
  while (i < flat.length) {
    const lexed = lexAt(flat, i, cursor, emphasis);
    if (!lexed) {
      buf += flat[i];
      i++;
      continue;
    }
    if ('text' in lexed) {
      buf += lexed.text;
    } else {
      if (buf) toks.push({ t: 'text', v: buf });
      buf = '';
      toks.push(lexed.tok);
    }
    i = lexed.end;
  }
  if (buf) toks.push({ t: 'text', v: buf });
  return toks;
}

/**
 * A dunder name in code (`self.__dict__`, `__init__()`, `__init__.py`) reads as
 * code, not as an underlined word; a lone `__word__` is underlined.
 */
function isDunderInCode(opener: DelimTok, inner: Tok, closer: DelimTok): boolean {
  return (
    (opener.codeBefore || closer.codeAfter) && inner.t === 'text' && /^[A-Za-z]\w*$/.test(inner.v)
  );
}

/** The span a matched pair makes: `~~` strikes, a double `_` underlines, a double `*` bolds, a single marker italicises. */
function wrapKind(ch: EmphasisChar, use: number): WrapKind {
  if (ch === '~') return 'strike';
  if (use === 2) return ch === '_' ? 'underline' : 'strong';
  return 'em';
}

/** The index of the innermost opener on `stack` that can still open, dropping used-up ones; -1 when none. */
function topOpener(out: Tok[], stack: number[]): number {
  // Openers get used up or wrapped into a nested span.
  while (stack.length > 0 && (out[stack[stack.length - 1]] as DelimTok).n === 0) stack.pop();
  return stack.length > 0 ? stack[stack.length - 1] : -1;
}

/** Wraps every span `closer` (the last token in `out`) closes, innermost opener first. */
function closeSpans(out: Tok[], stack: number[], closer: DelimTok): void {
  while (closer.close && closer.n > 0) {
    const openerIdx = topOpener(out, stack);
    if (openerIdx < 0) return;

    const opener = out[openerIdx] as DelimTok;
    const use = opener.n >= 2 && closer.n >= 2 ? 2 : 1;
    const innerCount = out.length - 2 - openerIdx;

    if (closer.ch === '_' && use === 2 && innerCount === 1 && isDunderInCode(opener, out[openerIdx + 1], closer)) {
      closer.close = false;
      return;
    }

    opener.n -= use;
    closer.n -= use;
    // [..., opener, inner…, closer] → [..., opener, wrap, closer]
    const inner = out.splice(openerIdx + 1, innerCount);
    out.splice(openerIdx + 1, 0, { t: 'wrap', kind: wrapKind(closer.ch, use), children: inner });
    // Everything that sat inside the span can no longer open anything.
    while (stack.length > 0 && stack[stack.length - 1] > openerIdx) stack.pop();
  }
}

/**
 * Matches closers to the nearest opener, nesting the tokens between them
 * (CommonMark style). One pass over the tokens with a stack of open delimiters
 * per marker, so the work is linear in the number of tokens.
 */
function applyEmphasis(input: Tok[]): Tok[] {
  const out: Tok[] = [];
  const openers: Record<EmphasisChar, number[]> = { '*': [], _: [], '~': [] };

  for (const tok of input) {
    out.push(tok);
    if (tok.t !== 'delim') continue;

    const stack = openers[tok.ch];
    closeSpans(out, stack, tok);
    if (tok.open && tok.n > 0) stack.push(out.length - 1);
  }
  return out;
}

function renderToks(toks: Tok[], keyPrefix: string): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = '';
  const flush = () => {
    if (buf) {
      out.push(buf);
      buf = '';
    }
  };

  toks.forEach((tok, idx) => {
    const key = `${keyPrefix}${idx}`;
    if (tok.t === 'text') {
      buf += tok.v;
    } else if (tok.t === 'delim') {
      buf += tok.ch.repeat(tok.n);
    } else if (tok.t === 'atom') {
      flush();
      out.push(<Fragment key={key}>{tok.node}</Fragment>);
    } else {
      flush();
      const kids = renderToks(tok.children, `${key}.`);
      if (tok.kind === 'strong') out.push(<strong key={key}>{kids}</strong>);
      else if (tok.kind === 'em') out.push(<em key={key}>{kids}</em>);
      else if (tok.kind === 'underline') out.push(<span key={key} className="underline">{kids}</span>);
      else out.push(<span key={key} className="line-through">{kids}</span>);
    }
  });
  flush();
  return out;
}

function plainToks(toks: Tok[]): string {
  let out = '';
  for (const tok of toks) {
    if (tok.t === 'text') out += tok.v;
    else if (tok.t === 'delim') out += tok.ch.repeat(tok.n);
    else if (tok.t === 'atom') out += tok.text;
    else out += plainToks(tok.children);
  }
  return out;
}

/** Renders the message's attachments that its text places inline (`<@file:id>`). */
export interface InlineFileRenderer {
  /** The rendered file, or null when the message has no such attachment (the token then shows nothing). */
  render: (attachmentId: string, key: string) => ReactNode | null;
}

/**
 * Tokenises a message body. Mentions are stored inline in `text`:
 *   <@userId>             → user
 *   <@userId:DisplayName> → user with name override
 *   <@type:id|Label>      → entity reference — clickable chip
 *   <@file:attachmentId>  → one of the message's attachments, via `files`
 * The `members` map resolves userId → display name for the user variants.
 * Returns null for an empty body.
 */
function tokenize(text: string, members?: Map<string, string>, files?: InlineFileRenderer): Tok[] | null {
  const segments = parseChatTokens(text);
  if (segments.length === 0) return null;

  const atoms: Atom[] = [];
  let flat = '';
  const keyCounts = new Map<string, number>();
  const nextKey = (base: string) => {
    const n = keyCounts.get(base) ?? 0;
    keyCounts.set(base, n + 1);
    return `${base}-${n}`;
  };

  for (const seg of segments) {
    if (seg.kind === 'text') {
      flat += seg.text.replaceAll(ATOM, '�');
    } else if (seg.kind === 'user') {
      const isEveryone = seg.userId === 'everyone';
      const name = isEveryone ? 'everyone' : (seg.displayName ?? members?.get(seg.userId) ?? seg.userId);
      flat += ATOM;
      atoms.push({
        node: (
          <span
            key={nextKey(`u-${seg.userId}`)}
            className="inline-block bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 rounded px-1.5 py-0.5 text-[12px] font-medium align-middle"
          >
            @{name}
          </span>
        ),
        text: `@${name}`,
      });
    } else if (seg.kind === 'file') {
      // Previews and surfaces without the attachments drop the file from the text.
      const node = files?.render(seg.attachmentId, nextKey(`f-${seg.attachmentId}`)) ?? null;
      if (node !== null) {
        flat += ATOM;
        atoms.push({ node, text: '' });
      }
    } else {
      flat += ATOM;
      atoms.push({
        node: (
          <EntityMentionChip
            key={nextKey(`e-${seg.entityType}-${seg.entityId}`)}
            type={seg.entityType}
            id={seg.entityId}
            fallbackLabel={seg.label}
          />
        ),
        text: `@${seg.label ?? `${seg.entityType}:${seg.entityId}`}`,
      });
    }
  }

  const emphasis = flat.length <= MAX_EMPHASIS_CHARS;
  const lexed = lex(flat, atoms, emphasis);
  return emphasis ? applyEmphasis(lexed) : lexed;
}

/**
 * Render message content with @mention badges, entity chips, links and inline
 * formatting. `files` renders the attachments the text places inline; without
 * it those tokens render nothing.
 */
export function renderMessageContent(
  text: string,
  members?: Map<string, string>,
  files?: InlineFileRenderer,
): ReactNode {
  const toks = tokenize(text, members, files);
  if (!toks) return text;
  const nodes = renderToks(toks, 'm');
  // Only file tokens nothing could render: show nothing rather than the raw tokens.
  if (nodes.length === 0) return null;
  if (nodes.length === 1 && typeof nodes[0] === 'string') return nodes[0];
  return nodes;
}

/**
 * One-line plain text of a message, for previews that cannot hold the rendered
 * form (reply quotes, the pinned bar, search results, drafts): mentions read
 * `@Name`, record chips `@Label`, formatting markers are dropped by the same
 * rules the message body uses, and line breaks collapse to single spaces.
 */
export function messagePreviewText(text: string, members?: Map<string, string>): string {
  const toks = tokenize(text, members);
  return (toks ? plainToks(toks) : text).replace(/\s+/g, ' ').trim();
}

/**
 * The message as plain text for somewhere outside WeldChat (a pull request
 * comment on the provider): like `messagePreviewText`, mentions read `@Name`
 * and internal tokens (`<@user:…>`, `<@file:…>`) never leak, but line breaks and
 * Markdown markers stay, since the provider renders Markdown itself.
 */
export function messagePlainText(text: string, members?: Map<string, string>): string {
  const toks = tokenize(text, members);
  return (toks ? plainToks(toks) : text).trim();
}
