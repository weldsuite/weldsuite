/**
 * URLs a person types or picks in a rich-text editor, made safe to put in the
 * DOM. The editors' bodies (help-center articles, news, changelog entries) are
 * saved and shown to other people, so a `javascript:` link typed into an
 * "Insert link" dialog would run in their session.
 *
 * Both helpers parse with `URL` and return the parser's own serialisation, never
 * the typed text: parsing strips the tab and newline tricks (`java\tscript:`)
 * that a prefix check would miss.
 */

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);
const IMAGE_PROTOCOLS = new Set(['http:', 'https:', 'blob:']);

const LINK_SCHEME = /^(?:https?|mailto|tel):/i;
const HAS_SCHEME = /^[a-z][a-z\d+.-]*:/i;
// `localhost:3000` and `example.com:8080` look like a scheme, but are a host and a port.
const HOST_WITH_PORT = /^[a-z\d.-]+:\d/i;
// A bare host starts with a letter or digit; `/path`, `#anchor` or `?query` do not.
const STARTS_LIKE_HOST = /^[\p{L}\p{N}]/u;

/**
 * The `href` for a link typed into an "Insert link" dialog: an http(s), mailto
 * or tel URL, with `https://` added to a bare host (`example.com`). Null for
 * anything else, including `javascript:` and `data:` URLs and relative paths:
 * the body is shown on other hosts, where a relative path would point elsewhere.
 */
export function safeLinkHref(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;

  let candidate = value;
  if (!LINK_SCHEME.test(value) && (!HAS_SCHEME.test(value) || HOST_WITH_PORT.test(value))) {
    if (!STARTS_LIKE_HOST.test(value)) return null;
    candidate = `https://${value}`;
  }

  try {
    const url = new URL(candidate);
    return LINK_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * The `src` for an image an editor shows (a cover image, an inserted picture):
 * http(s), a `blob:` URL for a file picked on this device, or an inline
 * `data:image/…` URL. A relative path resolves against the page. Undefined for
 * anything else, so it can go straight into an `<img src>`.
 */
export function safeImageSrc(value: string | null | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;

  try {
    const url = new URL(trimmed, document.baseURI);
    if (IMAGE_PROTOCOLS.has(url.protocol)) return url.href;
    if (url.protocol === 'data:' && url.pathname.toLowerCase().startsWith('image/')) return url.href;
    return undefined;
  } catch {
    return undefined;
  }
}
