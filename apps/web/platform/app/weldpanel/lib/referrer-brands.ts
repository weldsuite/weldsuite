/**
 * Which logo a traffic source gets in the overview's lists: the brand mark of
 * the sites that send most visitors (search engines, social networks, AI
 * chats, communities), a link for direct visits, an envelope for email, and a
 * letter tile for every other site.
 *
 * Decided in the browser from the value alone: no domain is sent anywhere to
 * fetch a favicon (the server's logo resolver is not served on the Rust
 * backend, and a public favicon service would learn every workspace's
 * referrers). Reads referrer hosts (`www.google.nl`, `news.ycombinator.com`)
 * and UTM sources (`google`, `linkedin`, `newsletter`) alike.
 */

export const REFERRER_BRANDS = [
  'google',
  'googleads',
  'googlegemini',
  'bing',
  'duckduckgo',
  'ecosia',
  'brave',
  'ycombinator',
  'producthunt',
  'github',
  'youtube',
  'reddit',
  'openai',
  'perplexity',
  'claude',
  'pinterest',
  'medium',
  'substack',
  'wikipedia',
  'whatsapp',
  'slack',
  'discord',
  'telegram',
  'bluesky',
  'mastodon',
  'stackoverflow',
  'linkedin',
  'x',
  'facebook',
  'instagram',
  'tiktok',
] as const;

export type ReferrerBrand = (typeof REFERRER_BRANDS)[number];

export type ReferrerIcon =
  | { kind: 'direct' }
  | { kind: 'email' }
  | { kind: 'brand'; brand: ReferrerBrand }
  | { kind: 'letter'; letter: string };

interface Rule {
  /** A host or any of its subdomains: `t.co`, `news.ycombinator.com`. */
  hosts?: readonly string[];
  /** A site's name under any top-level domain (`google.nl`, `www.google.co.uk`), or alone as a UTM source. */
  names?: readonly string[];
  /** Only these exact values, as UTM sources (`x`, `newsletter`). */
  values?: readonly string[];
}

/** First match wins, so the narrow rules (Gemini, Google Ads, webmail) come before the brand they live under. */
const RULES: readonly (readonly [ReferrerIcon, Rule])[] = [
  [
    { kind: 'email' },
    {
      hosts: ['mail.google.com', 'outlook.live.com', 'outlook.office.com', 'outlook.office365.com', 'mail.yahoo.com', 'mail.proton.me'],
      values: ['newsletter', 'email', 'e-mail', 'mail'],
    },
  ],
  [{ kind: 'brand', brand: 'googlegemini' }, { hosts: ['gemini.google.com', 'bard.google.com'], names: ['gemini'] }],
  [
    { kind: 'brand', brand: 'googleads' },
    { hosts: ['googleads.g.doubleclick.net', 'ads.google.com'], names: ['googleadservices', 'googleads', 'adwords'], values: ['google ads', 'google-ads', 'google_ads'] },
  ],
  [{ kind: 'brand', brand: 'google' }, { names: ['google'] }],
  [{ kind: 'brand', brand: 'bing' }, { names: ['bing'] }],
  [{ kind: 'brand', brand: 'duckduckgo' }, { names: ['duckduckgo'] }],
  [{ kind: 'brand', brand: 'ecosia' }, { names: ['ecosia'] }],
  [{ kind: 'brand', brand: 'brave' }, { hosts: ['search.brave.com'], names: ['brave'] }],
  [{ kind: 'brand', brand: 'ycombinator' }, { hosts: ['news.ycombinator.com'], names: ['ycombinator', 'hackernews'], values: ['hacker news', 'hacker-news', 'hn'] }],
  [{ kind: 'brand', brand: 'producthunt' }, { names: ['producthunt'], values: ['product hunt', 'product-hunt'] }],
  [{ kind: 'brand', brand: 'github' }, { names: ['github'] }],
  [{ kind: 'brand', brand: 'youtube' }, { hosts: ['youtu.be'], names: ['youtube'] }],
  [{ kind: 'brand', brand: 'reddit' }, { names: ['reddit'] }],
  [{ kind: 'brand', brand: 'openai' }, { hosts: ['chat.openai.com'], names: ['chatgpt', 'openai'] }],
  [{ kind: 'brand', brand: 'perplexity' }, { names: ['perplexity'] }],
  [{ kind: 'brand', brand: 'claude' }, { names: ['claude'] }],
  [{ kind: 'brand', brand: 'pinterest' }, { hosts: ['pin.it'], names: ['pinterest'] }],
  [{ kind: 'brand', brand: 'medium' }, { names: ['medium'] }],
  [{ kind: 'brand', brand: 'substack' }, { names: ['substack'] }],
  [{ kind: 'brand', brand: 'wikipedia' }, { names: ['wikipedia'] }],
  [{ kind: 'brand', brand: 'whatsapp' }, { hosts: ['wa.me'], names: ['whatsapp'] }],
  [{ kind: 'brand', brand: 'slack' }, { hosts: ['slack-redir.net'], names: ['slack'] }],
  [{ kind: 'brand', brand: 'discord' }, { names: ['discord'] }],
  [{ kind: 'brand', brand: 'telegram' }, { hosts: ['t.me'], names: ['telegram'] }],
  [{ kind: 'brand', brand: 'bluesky' }, { hosts: ['bsky.app'], names: ['bluesky'], values: ['bsky'] }],
  [{ kind: 'brand', brand: 'mastodon' }, { names: ['mastodon'] }],
  [{ kind: 'brand', brand: 'stackoverflow' }, { names: ['stackoverflow'] }],
  [{ kind: 'brand', brand: 'linkedin' }, { hosts: ['lnkd.in'], names: ['linkedin'] }],
  [{ kind: 'brand', brand: 'x' }, { hosts: ['x.com', 't.co'], names: ['twitter'], values: ['x'] }],
  [{ kind: 'brand', brand: 'facebook' }, { hosts: ['fb.com', 'fb.me'], names: ['facebook'], values: ['fb'] }],
  [{ kind: 'brand', brand: 'instagram' }, { names: ['instagram'], values: ['ig'] }],
  [{ kind: 'brand', brand: 'tiktok' }, { names: ['tiktok'] }],
];

/** `google.nl`, `www.google.co.uk`, `google.com.br`: the name, then one or two short top-level labels. */
const namePattern = (name: string) => new RegExp(`(?:^|\\.)${name}\\.(?:[a-z]{2,3}\\.)?[a-z]{2,}$`);
const NAME_PATTERNS = new Map(RULES.flatMap(([, rule]) => (rule.names ?? []).map((name) => [name, namePattern(name)] as const)));

function matches(value: string, rule: Rule): boolean {
  if (rule.values?.includes(value) || rule.names?.includes(value)) return true;
  if (rule.hosts?.some((host) => value === host || value.endsWith(`.${host}`))) return true;
  return rule.names?.some((name) => NAME_PATTERNS.get(name)!.test(value)) ?? false;
}

/** The labels of `co.uk`, `com.br` and the like that sit between a site's name and its country. */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ne', 'or', 'go']);

/** The site's name, for its tile: `bing.com` reads B, `blog.example.co.uk` reads E. */
function letterOf(value: string): string {
  const labels = value.split('.');
  let name = labels[0] ?? '';
  if (labels.length >= 2) {
    name = labels[labels.length - 2]!;
    if (labels.length >= 3 && SECOND_LEVEL.has(name)) name = labels[labels.length - 3]!;
  }
  const letter = /[\p{L}\p{N}]/u.exec(name)?.[0] ?? /[\p{L}\p{N}]/u.exec(value)?.[0];
  return letter ? letter.toLocaleUpperCase() : '?';
}

/** The icon for a referrer host or UTM source; `''` (no referrer) is a direct visit. */
export function referrerIcon(raw: string): ReferrerIcon {
  const value = raw
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/, 1)[0]!
    .replace(/\.$/, '')
    .replace(/^(?:www|m)\./, '');
  if (value === '') return { kind: 'direct' };
  for (const [icon, rule] of RULES) if (matches(value, rule)) return icon;
  return { kind: 'letter', letter: letterOf(value) };
}
