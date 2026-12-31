/**
 * What the shell does with an address outside WeldSuite: which ones open in a
 * web tab, which belong in the person's own browser, and which look
 * suspicious. No Electron in here, so the rules are tested on their own
 * (web-pages.test.ts).
 */

/** Where links to other websites open (Settings → Desktop). */
export type LinksOpen = 'tab' | 'beside' | 'browser';

export function readLinksOpen(value: unknown): LinksOpen {
  return value === 'beside' || value === 'browser' ? value : 'tab';
}

export function parseWebUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '' ? url : null;
  } catch {
    return null;
  }
}

function onHost(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

/** Providers that refuse to sign anyone in inside an app. */
const SIGN_IN_HOSTS = ['accounts.google.com', 'login.microsoftonline.com', 'login.live.com', 'appleid.apple.com'];

/** Checkouts: the bank or wallet they go on to needs the person's own browser. */
const PAYMENT_HOSTS = [
  'checkout.stripe.com',
  'buy.stripe.com',
  'pay.mollie.com',
  'paymentlink.mollie.com',
  'checkout.adyen.com',
  'adyen.link',
  'paypal.com',
  'pay.google.com',
  'pay.klarna.com',
  'pay.ideal.nl',
  'betaalverzoek.rabobank.nl',
  'tikkie.me',
];

/** Video calls need the camera and the microphone, which web tabs don't give out. */
const MEETING_HOSTS = ['meet.google.com', 'zoom.us', 'teams.microsoft.com', 'teams.live.com', 'webex.com', 'whereby.com', 'meet.jit.si'];

/** WeldSuite's own guest pages with a camera, next to the server: `app.example.eu` → `meet.example.eu`. */
function guestMeetingHost(serverUrl: string): string | null {
  const host = parseWebUrl(serverUrl)?.hostname ?? '';
  return host.startsWith('app.') ? `meet.${host.slice('app.'.length)}` : null;
}

export type BrowserReason = 'sign-in' | 'payment' | 'meeting';

/** Why a page belongs in the person's own browser; null when it can open here. */
export function browserReason(url: URL, serverUrl: string): BrowserReason | null {
  const host = url.hostname;
  const isOn = (domain: string) => onHost(host, domain);
  if (SIGN_IN_HOSTS.some(isOn)) return 'sign-in';
  if (PAYMENT_HOSTS.some(isOn) || (isOn('mollie.com') && url.pathname.startsWith('/checkout'))) return 'payment';
  if (MEETING_HOSTS.some(isOn) || host === guestMeetingHost(serverUrl)) return 'meeting';
  return null;
}

/** What is wrong with an address: the same signs WeldMail's link check looks for. */
export type AddressWarning = 'ip-host' | 'userinfo' | 'lookalike';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function addressWarning(url: URL): AddressWarning | null {
  // `https://bank.example@evil.example/`: everything before the @ is decoration.
  if (url.username || url.password) return 'userinfo';
  const host = url.hostname;
  if (LOCAL_HOSTS.has(host)) return null;
  // The URL parser has turned every notation (hex, one number) into this one.
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host) || host.startsWith('[')) return 'ip-host';
  // Letters from another alphabet that can pass for a known name. The address
  // is shown as it is written on the wire (xn--…).
  if (host.split('.').some((label) => label.startsWith('xn--'))) return 'lookalike';
  return null;
}

export interface AddressParts {
  before: string;
  /** The part that says whose site it is, shown in full contrast. */
  site: string;
  after: string;
}

/** Second-level suffixes under which anyone can register a name (`acme.co.uk`). */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'gob', 'nom']);

/** `https://www.shop.acme.co.uk/a?b` → `www.shop.` + `acme.co.uk` + `/a?b`. */
export function addressParts(address: string): AddressParts {
  const url = parseWebUrl(address);
  if (!url) return { before: '', site: address, after: '' };
  const labels = url.hostname.split('.');
  const suffix = labels.length > 2 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 2 : 1;
  const own = /^[\d.]+$/.test(url.hostname) || url.hostname.startsWith('[') ? labels.length : suffix + 1;
  const site = labels.slice(-own).join('.');
  const before = labels.slice(0, -own).map((label) => `${label}.`).join('');
  const path = `${url.pathname}${url.search}${url.hash}`;
  return {
    before: `${url.protocol === 'http:' ? 'http://' : ''}${before}`,
    site: url.port ? `${site}:${url.port}` : site,
    after: path === '/' ? '' : path,
  };
}

/** What someone typed in the address field: an address, or null when it isn't one. */
export function typedAddress(value: string): string | null {
  const text = value.trim();
  if (!text || /\s/.test(text)) return null;
  const hasScheme = /^https?:\/\//i.test(text);
  // `mailto:x`, `javascript:…`: a scheme that isn't the web's. `acme.com:8080` isn't one.
  if (!hasScheme && /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(text)) return null;
  const url = parseWebUrl(hasScheme ? text : `https://${text}`);
  if (!url) return null;
  // `jo@example.com` is someone's e-mail address, `3.14` a number.
  if (!hasScheme && (url.username || /^\d+(?:[.,]\d+){0,2}$/.test(text))) return null;
  return hasScheme || url.hostname.includes('.') || url.hostname === 'localhost' ? url.href : null;
}

/** Addresses of another kind than a website's. They're no question for Google, and may say what is on the computer. */
const OTHER_ADDRESS = /^(?:https?|about|blob|chrome|data|file|javascript|mailto|tel|view-source):\S/i;

/** The Google search for what someone typed in the address field, when that isn't an address. */
export function searchAddress(value: string): string | null {
  const text = value.trim();
  if (!text || OTHER_ADDRESS.test(text)) return null;
  return `https://www.google.com/search?${new URLSearchParams({ q: text }).toString()}`;
}

/** A page's title as a file name on every system. */
export function fileNameFor(title: string, extension: string): string {
  // eslint-disable-next-line no-control-regex
  const name = title.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  // Windows drops a dot or space at the end of a name.
  let end = name.length;
  while (end > 0 && '. '.includes(name.charAt(end - 1))) end--;
  return `${name.slice(0, end) || 'page'}.${extension}`;
}
