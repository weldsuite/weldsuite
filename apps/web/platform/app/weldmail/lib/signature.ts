/**
 * Email signatures in the compose editors.
 *
 * A signature sits in the editor as one block, `<div data-weld-signature="id">`,
 * after what the user writes. Marking it lets compose swap or remove it, keep it
 * when AI rewrites the body, and tell a body that only holds a signature from one
 * the user actually wrote (no send, no draft for the former).
 *
 * Signature HTML is written by other members (shared signatures) and lands in
 * this user's editor, so it is reduced to an allowlist before it gets there.
 * The same goes for every body written into the editor (`sanitizeComposerHtml`).
 */
import DOMPurify from 'dompurify';
import type { MailSignatureRow } from '@weldsuite/app-api-client';
import { buildComposeBodies, htmlToPlainText, type ComposeBodies } from './compose-body';

export const SIGNATURE_ATTRIBUTE = 'data-weld-signature';
const SIGNATURE_SELECTOR = `[${SIGNATURE_ATTRIBUTE}]`;

/** What is being written, which decides whether a signature goes in on its own. */
export type SignatureMode = 'new' | 'reply' | 'forward';

export type MailSignature = Pick<
  MailSignatureRow,
  'id' | 'name' | 'content' | 'isDefault' | 'type' | 'accountIds' | 'includeInReplies' | 'includeInForwards'
> &
  Partial<Pick<MailSignatureRow, 'position'>>;

/** Where a signature sits in a reply: right under what was written, or under the quoted original. */
export type SignaturePosition = MailSignatureRow['position'];

// What a signature needs: text formatting, links, images (logos) and the
// tables signature generators lay them out with.
const ALLOWED_TAGS = [
  'a', 'b', 'br', 'div', 'em', 'font', 'hr', 'i', 'img', 'li', 'ol', 'p', 's', 'small',
  'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr',
  'u', 'ul',
];
const TEMPLATE_TAGS = [...ALLOWED_TAGS, 'blockquote', 'code', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre'];
const ALLOWED_ATTR = [
  'href', 'src', 'alt', 'title', 'width', 'height', 'style', 'color', 'face', 'size',
  'align', 'valign', 'colspan', 'rowspan', 'cellpadding', 'cellspacing', 'border',
];
// http(s), mailto, tel and relative URLs; images may also be inline data URLs.
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto|tel):|data:image\/(?:png|gif|jpeg|webp);|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;
// Inline styles stay (signatures are styled), except what could lift the
// signature out of the editor and over the rest of the app.
const BLOCKED_STYLE_PROPERTIES = ['position', 'z-index', 'inset', 'top', 'left', 'right', 'bottom', 'transform'];

// A whole body being written: also quoted mails, their `cid:` images and the
// markers this editor and other mail clients leave in the markup.
const COMPOSER_URI_REGEXP = /^(?:(?:https?|mailto|tel|cid|blob):|data:image\/(?:png|gif|jpeg|webp);|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;
// Page-wide styles and form controls have no place inside the app.
const COMPOSER_FORBIDDEN_TAGS = [
  'style', 'form', 'input', 'textarea', 'select', 'option', 'button', 'label', 'dialog',
];
const COMPOSER_MARKERS = [SIGNATURE_ATTRIBUTE, 'data-weld-forward'];
// The classes mail clients mark quotes and signatures with. Any other class
// would pick up the app's own styles.
const MAIL_CLIENT_CLASS = /^(?:gmail|moz|yahoo|protonmail)[-_]/;

let purifier: ReturnType<typeof DOMPurify> | null = null;

function getPurifier() {
  if (purifier) return purifier;
  // Own instance, so these hooks never reach another DOMPurify user.
  purifier = DOMPurify(window);
  purifier.addHook('afterSanitizeAttributes', (node) => {
    const classes = node.getAttribute('class');
    if (classes !== null) {
      const kept = classes.split(/\s+/).filter((name) => MAIL_CLIENT_CLASS.test(name));
      if (kept.length > 0) node.setAttribute('class', kept.join(' '));
      else node.removeAttribute('class');
    }
    if (node.nodeName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    const style = (node as HTMLElement).style;
    if (style && node.hasAttribute('style')) {
      for (const property of BLOCKED_STYLE_PROPERTIES) style.removeProperty(property);
      if (!style.cssText) node.removeAttribute('style');
    }
  });
  return purifier;
}

export function sanitizeSignatureHtml(html: string): string {
  return sanitizeTo(html, ALLOWED_TAGS);
}

/**
 * The same allowlist for an email template, which lands in the editor the same
 * way, plus the headings and quotes a whole mail may have.
 */
export function sanitizeTemplateHtml(html: string): string {
  return sanitizeTo(html, TEMPLATE_TAGS);
}

/**
 * A body on its way into the compose editor (a stored draft, an AI text):
 * any formatting, without scripts, event handlers, page-wide styles, forms or
 * anything positioned over the app.
 */
export function sanitizeComposerHtml(html: string): string {
  return getPurifier().sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: COMPOSER_FORBIDDEN_TAGS,
    FORBID_ATTR: ['id', 'name'],
    ADD_ATTR: COMPOSER_MARKERS,
    ADD_URI_SAFE_ATTR: COMPOSER_MARKERS,
    ALLOWED_URI_REGEXP: COMPOSER_URI_REGEXP,
    ALLOW_DATA_ATTR: false,
  });
}

function sanitizeTo(html: string, allowedTags: string[]): string {
  return getPurifier().sanitize(html, {
    ALLOWED_TAGS: allowedTags,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}

/** Whether a signature may be used with the account; no accounts means every account. */
export function signatureAppliesTo(signature: Pick<MailSignature, 'accountIds'>, accountId: string | undefined): boolean {
  if (!signature.accountIds?.length) return true;
  return accountId !== undefined && signature.accountIds.includes(accountId);
}

const isPersonal = (signature: Pick<MailSignature, 'type'>) => signature.type === 'personal';

/** The signatures the picker offers for an account: the user's own first, then by name. */
export function signaturesForAccount<T extends MailSignature>(signatures: T[], accountId: string | undefined): T[] {
  return signatures
    .filter((signature) => signatureAppliesTo(signature, accountId))
    .sort((a, b) => Number(isPersonal(b)) - Number(isPersonal(a)) || a.name.localeCompare(b.name));
}

function allowedIn(signature: MailSignature, mode: SignatureMode): boolean {
  if (mode === 'reply') return signature.includeInReplies;
  if (mode === 'forward') return signature.includeInForwards;
  return true;
}

/**
 * The signature compose inserts on its own, if any: a default that applies to
 * the account and is allowed for this kind of mail. The user's own beats a
 * shared one, and one set up for this account beats one for every account.
 */
export function pickDefaultSignature<T extends MailSignature>(
  signatures: T[],
  accountId: string | undefined,
  mode: SignatureMode,
): T | null {
  // Doubled so that, in a tie, one for specific people beats the company's (as the server picks).
  const rank = (signature: T) =>
    ((isPersonal(signature) ? 0 : 2) + (signature.accountIds?.length ? 0 : 1)) * 2 + (signature.type === 'company' ? 1 : 0);
  const candidates = signatures
    .filter((signature) => signature.isDefault && signatureAppliesTo(signature, accountId) && allowedIn(signature, mode))
    .sort((a, b) => rank(a) - rank(b));
  return candidates[0] ?? null;
}

/** The signature block's id, or null when the editor has none. */
export function currentSignatureId(editor: HTMLElement | null): string | null {
  return editor?.querySelector(SIGNATURE_SELECTOR)?.getAttribute(SIGNATURE_ATTRIBUTE) ?? null;
}

/**
 * The content of each signature as it goes into an editor, all versions seen
 * so far, newest last. What a block holds beyond it was typed by the user.
 */
const knownContents = new Map<string, string[]>();

/** Remembers the signatures that may be in an editor, so text typed into one can be told apart from it. */
export function rememberSignatures(signatures: ReadonlyArray<Pick<MailSignature, 'id' | 'content'>>): void {
  signatures.forEach((signature) => rememberContent(signature.id, `<br>${sanitizeSignatureHtml(signature.content)}`));
}

function rememberContent(id: string, html: string): void {
  const versions = knownContents.get(id) ?? [];
  if (versions.at(-1) === html) return;
  knownContents.set(id, [...versions.filter((version) => version !== html), html]);
}

function buildSignatureBlock(signature: Pick<MailSignature, 'id' | 'content'>): HTMLDivElement {
  const block = document.createElement('div');
  block.setAttribute(SIGNATURE_ATTRIBUTE, signature.id);
  // The empty line keeps the signature apart from the text above it.
  const content = `<br>${sanitizeSignatureHtml(signature.content)}`;
  block.innerHTML = content;
  rememberContent(signature.id, content);
  return block;
}

// Browsers turn a space into a non-breaking one while typing next to it.
const plainText = (value: string | null) => (value ?? '').replaceAll('\u00a0', ' ');

const isImageless = (node: Node) => !(node instanceof Element) || !node.matches('img') && !node.querySelector('img');

const sameNode = (a: Node, b: Node) =>
  a.nodeName === b.nodeName && plainText(a.textContent) === plainText(b.textContent) && isImageless(a) === isImageless(b);

/** How many items two lists share at the start, and after that at the end. */
function sharedEnds<T>(a: ArrayLike<T>, b: ArrayLike<T>, same: (x: T, y: T) => boolean): { start: number; end: number } {
  const most = Math.min(a.length, b.length);
  let start = 0;
  while (start < most && same(a[start], b[start])) start += 1;
  let end = 0;
  while (end < most - start && same(a[a.length - 1 - end], b[b.length - 1 - end])) end += 1;
  return { start, end };
}

/**
 * Takes the text typed into a signature's own text out of `node`. A changed
 * word ("CEO" to "CTO") is the user editing the signature, and stays.
 */
function takeTypedText(node: Text, original: Text): Text | null {
  const now = plainText(node.data);
  const before = plainText(original.data);
  const { start, end } = sharedEnds(now, before, (x, y) => x === y);
  const typed = node.data.slice(start, node.data.length - end);
  const onlyAdded = start + end === before.length;
  if (!typed.trim() || (!onlyAdded && !/\s/.test(typed.trim()))) return null;
  node.data = before;
  return document.createTextNode(typed);
}

/** Takes what the user typed out of `parent`, which held `original` before. */
function takeTypedNodes(parent: Node, original: Node): { above: Node[]; below: Node[] } {
  const now = Array.from(parent.childNodes);
  const before = Array.from(original.childNodes);
  const { start, end } = sharedEnds<Node>(now, before, sameNode);
  const changed = now.slice(start, now.length - end);
  const replaced = before.slice(start, before.length - end);
  const taken: Node[] = [];
  changed.forEach((node, index) => {
    const counterpart = replaced[index];
    if (node instanceof Text && counterpart instanceof Text) {
      const text = takeTypedText(node, counterpart);
      if (text) taken.push(text);
    } else if (node instanceof Element && counterpart?.nodeName === node.nodeName && node.childNodes.length > 0) {
      const inner = takeTypedNodes(node, counterpart);
      taken.push(...inner.above, ...inner.below);
    } else {
      node.parentNode?.removeChild(node);
      taken.push(node);
    }
  });
  // Typed on the empty line above the signature, which then comes after it or is gone.
  const isAbove = start === 0 && end > 0 && end >= before.length - 1;
  return isAbove ? { above: taken, below: [] } : { above: [], below: taken };
}

const isBlock = (node: Node) => node instanceof Element && /^(DIV|P|UL|OL|TABLE|BLOCKQUOTE|PRE|HR|H[1-6])$/.test(node.nodeName);

const hasContent = (node: Node) =>
  Boolean(plainText(node.textContent).trim()) ||
  (node instanceof Element && (node.matches('img, hr, table') || node.querySelector('img, hr, table') !== null));

/** The nodes as lines of their own: loose text goes into a `<div>`, as the editor writes it. */
function asLines(nodes: Node[]): Node[] {
  // Empty lines count between lines of text, not around them.
  const first = nodes.findIndex(hasContent);
  if (first < 0) return [];
  const lines: Node[] = [];
  let open: HTMLElement | null = null;
  for (const node of nodes.slice(first, nodes.findLastIndex(hasContent) + 1)) {
    if (isBlock(node)) {
      open = null;
      lines.push(node);
      continue;
    }
    if (!open) {
      open = document.createElement('div');
      lines.push(open);
    }
    open.appendChild(node);
    if (node.nodeName === 'BR') open = null;
  }
  return lines;
}

/**
 * Moves what the user typed inside the signature block out of it, to right
 * above or below. The empty space under a signature puts the cursor at its end,
 * so a mail typed there lands inside the block (and Enter splits the block in
 * two). Leaves one block, holding the signature only.
 */
function moveTypedTextOutOfSignature(root: ParentNode): void {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(SIGNATURE_SELECTOR));
  const [block, ...split] = blocks;
  if (!block) return;
  const versions = knownContents.get(block.getAttribute(SIGNATURE_ATTRIBUTE) ?? '') ?? [];
  // A signature never seen here can't be told apart from what was typed in it.
  if (versions.length === 0) return;
  for (const part of split) {
    const line = document.createElement('div');
    line.append(...Array.from(part.childNodes));
    part.remove();
    block.appendChild(line);
  }
  const text = plainText(block.textContent);
  const originals = versions.map((html) => {
    const original = document.createElement('div');
    original.innerHTML = html;
    return original;
  });
  // Untouched, whatever happened to the markup (a saved draft).
  if (originals.some((original) => plainText(original.textContent) === text)) return;
  // The version of which most is still there: all of it, unless the user edited it too.
  const kept = originals.map((candidate) => {
    const before = plainText(candidate.textContent);
    const { start, end } = sharedEnds(text, before, (x, y) => x === y);
    return before.length > 0 ? (start + end) / before.length : 0;
  });
  const best = Math.max(...kept);
  // Hardly any: a version from before this session, not a signature with text in it.
  if (best < 0.5) return;
  const original = originals[kept.lastIndexOf(best)];
  const { above, below } = takeTypedNodes(block, original);
  block.before(...asLines(above));
  block.after(...asLines(below));
}

/** The signature block's own markup, or null when the editor has none. */
export function signatureBlockHtml(editor: HTMLElement): string | null {
  return editor.querySelector(SIGNATURE_SELECTOR)?.outerHTML ?? null;
}

/** Whether `html` (from `signatureBlockHtml`) is the block this version of the signature makes. */
export function isSignatureBlockOf(html: string, signature: Pick<MailSignature, 'id' | 'content'>): boolean {
  return buildSignatureBlock(signature).outerHTML === html;
}

const isBlankEditor = (editor: HTMLElement) =>
  !editor.textContent?.trim() && !editor.querySelector('img, li, hr, table');

/**
 * Puts the signature in the editor, replacing the one already there, or takes
 * it out when `signature` is null. A blank editor gets an empty line to write on
 * above the signature, with the caret on it when the editor has focus.
 */
export function applySignature(
  editor: HTMLElement,
  signature: Pick<MailSignature, 'id' | 'content'> | null,
): void {
  moveTypedTextOutOfSignature(editor);
  const existing = editor.querySelector(SIGNATURE_SELECTOR);
  if (!signature) {
    existing?.remove();
    // Truly empty again, so the placeholder shows.
    if (existing && isBlankEditor(editor)) editor.innerHTML = '';
    return;
  }
  const block = buildSignatureBlock(signature);
  if (existing) {
    existing.replaceWith(block);
    return;
  }
  if (isBlankEditor(editor)) {
    editor.innerHTML = '<div><br></div>';
    editor.appendChild(block);
    if (document.activeElement === editor) placeCaretAtStart(editor);
    return;
  }
  editor.appendChild(block);
}

function placeCaretAtStart(editor: HTMLElement) {
  const selection = window.getSelection();
  const first = editor.firstChild;
  if (!selection || !first) return;
  const range = document.createRange();
  range.setStart(first, 0);
  range.collapse(true);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Replaces what the user wrote (e.g. with an AI draft) and keeps the signature
 * below it. HTML that brings its own signature (a saved draft) keeps that one.
 */
export function replaceBodyKeepingSignature(editor: HTMLElement, html: string): void {
  // What was typed into the signature is part of what gets replaced.
  moveTypedTextOutOfSignature(editor);
  const block = editor.querySelector(SIGNATURE_SELECTOR);
  editor.innerHTML = sanitizeComposerHtml(html);
  if (block && !editor.querySelector(SIGNATURE_SELECTOR)) editor.appendChild(block);
}

/** The editor HTML without the signature block. */
export function stripSignatureHtml(html: string): string {
  if (!html.includes(SIGNATURE_ATTRIBUTE)) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  moveTypedTextOutOfSignature(doc.body);
  doc.querySelectorAll(SIGNATURE_SELECTOR).forEach((block) => block.remove());
  return doc.body.innerHTML;
}

/** The text the user wrote, signature left out. Empty means there is nothing to send or keep. */
export function userWrittenText(html: string): string {
  return htmlToPlainText(stripSignatureHtml(html));
}

/** The position of the signature block in `html`, looked up among `signatures`; `above` when unknown. */
export function signaturePositionIn(
  html: string,
  signatures: ReadonlyArray<Pick<MailSignature, 'id' | 'position'>>,
): SignaturePosition {
  if (!html.includes(SIGNATURE_ATTRIBUTE)) return 'above';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const id = doc.querySelector(SIGNATURE_SELECTOR)?.getAttribute(SIGNATURE_ATTRIBUTE);
  return signatures.find((signature) => signature.id === id)?.position ?? 'above';
}

/** The editor HTML split into what was written and the signature block's own markup (null when there is none). */
export function splitSignatureBlock(html: string): { body: string; block: string | null } {
  if (!html.includes(SIGNATURE_ATTRIBUTE)) return { body: html, block: null };
  const doc = new DOMParser().parseFromString(html, 'text/html');
  moveTypedTextOutOfSignature(doc.body);
  const blocks = doc.querySelectorAll(SIGNATURE_SELECTOR);
  if (blocks.length === 0) return { body: html, block: null };
  const block = blocks[0].outerHTML;
  blocks.forEach((found) => found.remove());
  return { body: doc.body.innerHTML, block };
}

/**
 * A reply's text and HTML parts with the quoted original added by `quote`. The
 * signature stays right under what was written (`above` the quote, as every
 * mail client does by default) or moves under the quote (`below`).
 */
export function quoteWithSignature(
  editorHtml: string,
  position: SignaturePosition,
  quote: (bodies: ComposeBodies) => ComposeBodies,
): ComposeBodies {
  const bodiesOf = (html: string): ComposeBodies => ({ body: buildComposeBodies(html).body, htmlBody: html });
  const { body, block } = position === 'below' ? splitSignatureBlock(editorHtml) : { body: editorHtml, block: null };
  if (!block) return quote(bodiesOf(editorHtml));
  const quoted = quote(bodiesOf(body));
  const signatureText = buildComposeBodies(block).body;
  return {
    body: signatureText ? `${quoted.body}\n\n${signatureText}` : quoted.body,
    htmlBody: `${quoted.htmlBody}${block}`,
  };
}

/**
 * The `data:` image URLs in signature HTML. Most mail clients (Gmail, Outlook)
 * block images embedded that way, so the editor uploads them and links to the
 * hosted copy instead.
 */
export function embeddedImageSources(html: string): string[] {
  if (!/src\s*=\s*["']?data:/i.test(html)) return [];
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const sources = Array.from(doc.querySelectorAll('img'))
    .map((img) => img.getAttribute('src') ?? '')
    .filter((src) => /^data:image\//i.test(src));
  return Array.from(new Set(sources));
}

/** `html` with every image whose `src` is a key of `replacements` pointed at its value. */
export function replaceImageSources(html: string, replacements: ReadonlyMap<string, string>): string {
  if (replacements.size === 0) return html;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('img').forEach((img) => {
    const next = replacements.get(img.getAttribute('src') ?? '');
    if (next) img.setAttribute('src', next);
  });
  return doc.body.innerHTML;
}

/** A `data:` URL as a file to upload, named after its type (`image.png`). */
export function dataUrlToFile(dataUrl: string, name = 'image'): File | null {
  const match = /^data:(image\/(png|gif|jpeg|webp));base64,(.*)$/i.exec(dataUrl.trim());
  if (!match) return null;
  const [, type, subtype, data] = match;
  let binary: string;
  try {
    binary = atob(data);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.codePointAt(i) ?? 0;
  const extension = subtype.toLowerCase() === 'jpeg' ? 'jpg' : subtype.toLowerCase();
  return new File([bytes], `${name}.${extension}`, { type: type.toLowerCase() });
}
