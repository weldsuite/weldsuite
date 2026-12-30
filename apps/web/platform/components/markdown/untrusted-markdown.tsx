/**
 * How Markdown that a model or an outside system wrote is rendered (agent
 * replies, AI summaries). An image loads by itself and so tells its host that
 * the text was read, together with whatever the URL holds: only the platform's
 * own images load, any other is a link the reader can choose to open.
 */
import { createContext, useContext, type ComponentProps } from 'react';
import { defaultUrlTransform, type Components, type ExtraProps } from 'react-markdown';
import { getAppApiUrl } from '@/lib/api/public-env';

/** WeldSuite's public file hosts. */
const FILE_ORIGINS = ['https://files.weldsuite.eu', 'https://files.weldsuite.org'];

const INLINE_IMAGE = /^(?:data:image\/|blob:)/i;
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

const InsideLink = createContext(false);

function resolve(url: string): URL | null {
  try {
    return new URL(url, window.location.origin);
  } catch {
    return null;
  }
}

/** Whether an image may load by itself: inline data, or one of the platform's own origins. */
export function isOwnImageSrc(src: string): boolean {
  if (INLINE_IMAGE.test(src)) return true;
  const url = resolve(src);
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) return false;
  const own = [window.location.origin, resolve(getAppApiUrl())?.origin, ...FILE_ORIGINS];
  return own.includes(url.origin);
}

/** react-markdown's URL filter, which also keeps inline image data. */
export function untrustedUrlTransform(url: string, key: string): string {
  if (key === 'src' && INLINE_IMAGE.test(url)) return url;
  return defaultUrlTransform(url);
}

export function MarkdownLink({ node: _node, href, children, ...props }: Readonly<ComponentProps<'a'> & ExtraProps>) {
  const url = href ? resolve(href) : null;
  if (!url || !LINK_PROTOCOLS.has(url.protocol)) return <span>{children}</span>;
  // A jump within the text (a footnote) stays where it is.
  const target = href?.startsWith('#') ? undefined : '_blank';
  return (
    <a {...props} href={href} target={target} rel="noopener noreferrer">
      <InsideLink.Provider value>{children}</InsideLink.Provider>
    </a>
  );
}

function MarkdownImage({ node: _node, src, alt, ...props }: Readonly<ComponentProps<'img'> & ExtraProps>) {
  const insideLink = useContext(InsideLink);
  const source = typeof src === 'string' ? src : '';
  if (source && isOwnImageSrc(source)) return <img {...props} src={source} alt={alt ?? ''} />;
  const url = source ? resolve(source) : null;
  const linkable = url !== null && (url.protocol === 'https:' || url.protocol === 'http:');
  const label = alt || (linkable ? url.host : '');
  if (!linkable || insideLink) return <span>{label}</span>;
  return (
    <a href={source} target="_blank" rel="noopener noreferrer">
      {label}
    </a>
  );
}

/** The `components` for a `<Markdown>` of untrusted text; pair with `untrustedUrlTransform`. */
export const UNTRUSTED_MARKDOWN_COMPONENTS: Components = { a: MarkdownLink, img: MarkdownImage };
