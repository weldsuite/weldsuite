/**
 * Reduces the HTML of a text block to the subset WeldBound allows: p, br,
 * strong, b, em, i, u, a[href], ul, ol, li and span[style: color only]. The
 * server sanitizes again before it renders; this keeps what the editor holds
 * (and what the canvas puts into the page) inside the same subset.
 */

import DOMPurify from 'dompurify';

const ALLOWED_TAGS = ['p', 'br', 'strong', 'b', 'em', 'i', 'u', 'a', 'ul', 'ol', 'li', 'span'];
const ALLOWED_ATTR = ['href', 'style'];
// Same URL schemes as the mail signatures: web links, mail and phone links, relative links (merge tags such as `{{ links.web_view }}`).
const ALLOWED_URI_REGEXP = /^(?:(?:https?|mailto|tel):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;
const COLOR_VALUE = /^(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/i;

let purifier: ReturnType<typeof DOMPurify> | null = null;

function getPurifier(): ReturnType<typeof DOMPurify> {
  if (purifier) return purifier;
  // Own instance, so the hooks never reach another DOMPurify user.
  purifier = DOMPurify(window);
  purifier.addHook('afterSanitizeAttributes', (node) => {
    if (!(node instanceof HTMLElement)) return;
    if (node.hasAttribute('style')) {
      const color = node.style.color;
      node.removeAttribute('style');
      if (node.nodeName === 'SPAN' && color && COLOR_VALUE.test(color)) node.style.color = color;
    }
    if (node.nodeName === 'A' && node.hasAttribute('href')) {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
  });
  return purifier;
}

/** The allowed subset of `html`; anything else is dropped (its text stays). */
export function sanitizeTextHtml(html: string): string {
  return getPurifier().sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}

/** The text of an HTML snippet without markup (for summaries in the canvas). */
export function htmlToText(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = sanitizeTextHtml(html);
  return (template.content.textContent ?? '').replace(/\s+/g, ' ').trim();
}
