import DOMPurify from 'dompurify';
import { SAFE_LENGTH, SAFE_URI_REGEXP, filterInlineStyle } from './sanitize-article-html';

// A paginated document's HTML is a Drive file: whoever can write the file decides
// its markup, and the editor loads it into the reader's own session. So it is
// reduced to document markup before it reaches `innerHTML`: no script, event
// handler, `javascript:` URL, form control, frame or <style>; inline styles only
// the formatting the editor writes; classes and data attributes only its own.

const ALLOWED_TAGS = [
  'a', 'b', 'blockquote', 'br', 'caption', 'code', 'col', 'colgroup', 'del', 'div',
  'em', 'font', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'li',
  'mark', 'ol', 'p', 'pre', 's', 'small', 'span', 'strike', 'strong', 'sub', 'sup',
  'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul',
];

// `font` carries `size`, `face` and `color` while a font size is being applied.
const ALLOWED_ATTR = [
  'href', 'src', 'alt', 'title', 'width', 'height', 'align', 'dir', 'style', 'start',
  'colspan', 'rowspan', 'color', 'face', 'size', 'class', 'data-checked', 'data-pgn-pushed',
];

// The editor's paragraph spacing and indents, on top of the article formatting.
const DOC_STYLES: Record<string, RegExp[]> = {
  'margin-top': [SAFE_LENGTH],
  'margin-bottom': [SAFE_LENGTH],
  'padding-left': [SAFE_LENGTH],
};

const ALLOWED_CLASSES = new Set(['pgn-checklist']);

// Own instance, so the hook below never leaks into another DOMPurify user.
const purifier = DOMPurify(window);

purifier.addHook('afterSanitizeAttributes', (node) => {
  if (node.hasAttribute('style')) {
    const safe = filterInlineStyle(node.getAttribute('style') ?? '', DOC_STYLES);
    if (safe) node.setAttribute('style', safe);
    else node.removeAttribute('style');
  }

  if (node.hasAttribute('class')) {
    const kept = (node.getAttribute('class') ?? '')
      .split(/\s+/)
      .filter((token) => ALLOWED_CLASSES.has(token));
    if (kept.length > 0) node.setAttribute('class', kept.join(' '));
    else node.removeAttribute('class');
  }

  if (node.nodeName === 'A' && node.hasAttribute('href')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }

  // An image is fetched with the reader's IP and this page as the referrer.
  if (node.nodeName === 'IMG') {
    node.setAttribute('referrerpolicy', 'no-referrer');
  }
});

/** Sanitize a stored paginated document before the editor shows it. */
export function sanitizeDocHtml(html: string | null | undefined): string {
  if (!html) return '';
  return purifier.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP: SAFE_URI_REGEXP,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}
