import { z } from 'zod';
import { hostOf } from '@weldsuite/app-api-client/schemas/weldpass-passwords';
import type { BrowserGroup, BrowserPageText, BrowserSource } from '@/types/weldsuite-desktop';

export { hostOf };

/** A web address, and nothing a link must not run (`javascript:`). */
export function webAddress(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** The page's origin when a password may go to it: encrypted, or this computer. */
export function fillOrigin(address: string): string | null {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' || (url.protocol === 'http:' && url.hostname === 'localhost') ? url.origin : null;
  } catch {
    return null;
  }
}

interface SourceLines {
  pageLine: string;
  emailLine: string;
  sourceLine: string;
}

/** Values may hold `$&` or `{url}` themselves, so each place is filled once, as is. */
function fill(template: string, title: string, url: string): string {
  return template.replace(/\{(title|url)\}/g, (_, key: string) => (key === 'title' ? title : url));
}

/** What a saved page says about where it came from: the comment, the page, and the email or page it was opened from. */
export function savedLines(
  texts: SourceLines,
  page: { url: string; title: string; source: BrowserSource | null },
  comment: string,
): string[] {
  const { source } = page;
  const lines = [comment.trim(), fill(texts.pageLine, page.title, page.url)];
  if (source) lines.push(fill(source.messageId ? texts.emailLine : texts.sourceLine, source.title, source.url));
  return lines.filter(Boolean);
}

export interface CompanyDetails {
  name: string;
  website: string;
  email: string;
  phone: string;
  vatNumber: string;
  street: string;
  postalCode: string;
  city: string;
  country: string;
  description: string;
}

/** What the page says about the company behind it, for the person to check. */
export function detailsFromPage(page: BrowserPageText | null, url: string): CompanyDetails {
  const about = page?.organization;
  const host = hostOf(url) ?? '';
  return {
    name: about?.name || page?.siteName || '',
    website: host.replace(/^www\./, ''),
    email: about?.email || page?.emails[0] || '',
    phone: about?.phone || page?.phones[0] || '',
    vatNumber: about?.vatNumber ?? '',
    street: about?.street ?? '',
    postalCode: about?.postalCode ?? '',
    city: about?.city ?? '',
    country: about?.country ?? '',
    description: page?.description ?? '',
  };
}

const text = (max: number) =>
  z
    .string()
    .nullish()
    .transform((value) => value?.trim().slice(0, max) || undefined)
    .catch(undefined);

const agentDetails = z.object({
  name: text(255),
  email: text(255),
  phone: text(50),
  vatNumber: text(50),
  street: text(200),
  postalCode: text(20),
  city: text(100),
  country: text(100),
  description: text(1000),
});

/** What WeldAgent is asked for "Fill in with WeldAgent"; the answer goes through `detailsFromReply`. */
export const DETAILS_QUESTION =
  'Take the details of the company behind this website from the page. ' +
  'Answer with one JSON object and nothing else, no tools and no explanation, with these keys: ' +
  'name, email, phone, vatNumber, street, postalCode, city, country, description (one sentence on what it does). ' +
  'Use null for what the page does not say. Never guess.';

/** The company details in the agent's answer; null when there are none. */
export function detailsFromReply(reply: string): Partial<CompanyDetails> | null {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  let value: unknown;
  try {
    value = JSON.parse(reply.slice(start, end + 1));
  } catch {
    return null;
  }
  const parsed = agentDetails.safeParse(value);
  if (!parsed.success) return null;
  const found = Object.fromEntries(Object.entries(parsed.data).filter(([, given]) => given !== undefined));
  return Object.keys(found).length > 0 ? found : null;
}

const MAX_SHARED_TABS = 30;
/** Chat apps and browsers cut a longer link. */
const MAX_LINK_LENGTH = 8000;

export interface SharedTabs {
  name: string;
  color?: string;
  record: BrowserGroup['record'];
  tabs: { url: string; title: string }[];
}

const sharedSchema = z.object({
  name: z.string().trim().min(1).max(100),
  color: z.string().max(20).optional().catch(undefined),
  record: z
    .object({ type: z.enum(['company', 'project']), id: z.string().min(1).max(64), name: z.string().min(1).max(200) })
    .nullish()
    .catch(null),
  tabs: z.array(z.object({ url: z.string(), title: z.string().max(300).catch('') })).max(MAX_SHARED_TABS),
});

/**
 * A group as the part of a link after `#`, which browsers don't send to the
 * server: the addresses of the tabs stay out of its logs. Null when it's too
 * long for a link.
 */
export function encodeSharedTabs(group: Pick<BrowserGroup, 'name' | 'color' | 'record' | 'tabs'>): string | null {
  if (group.tabs.length > MAX_SHARED_TABS) return null;
  const { name, color, record } = group;
  const tabs = group.tabs.map(({ url, title }) => ({ url, title: title.slice(0, 120) }));
  const encoded = encodeURIComponent(JSON.stringify({ name, color, record, tabs }));
  return encoded.length > MAX_LINK_LENGTH ? null : encoded;
}

/** The group of a shared link, with only web addresses in it; null when the link is broken. */
export function decodeSharedTabs(hash: string): SharedTabs | null {
  try {
    const parsed = sharedSchema.safeParse(JSON.parse(decodeURIComponent(hash.replace(/^#/, ''))));
    if (!parsed.success) return null;
    const tabs = parsed.data.tabs.flatMap(({ url, title }) => {
      const address = webAddress(url);
      return address ? [{ url: address, title }] : [];
    });
    return tabs.length > 0 ? { ...parsed.data, record: parsed.data.record ?? null, tabs } : null;
  } catch {
    return null;
  }
}
