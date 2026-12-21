/**
 * The recording plugin: rrweb's `record()` (MIT), masked per the project's
 * masking level, cut into chunks and sent gzipped to `POST {collector}/r`.
 *
 * Built on its own as `dist/panel-recorder.global.js`, which the collector
 * serves as `/rec.js` and the core loads only for a consented, sampled
 * session on a page that isn't excluded. Apps that bundle the SDK can import
 * {@link createRecorder} from `@weldsuite/panel-sdk/recorder` and pass it to
 * `init()` instead.
 *
 * - A chunk is sent every 10 seconds, at about 64 KB of events, when the tab
 *   is hidden and on page hide. A full snapshot always starts a new chunk
 *   (`f=1`).
 * - Only a visible tab records: hidden, it sends what it has and stops; shown
 *   again, it starts over with a full snapshot. Two tabs of one session then
 *   don't interleave, and chunk numbers stay in order (they are counted per
 *   session in localStorage, across the session's pages and tabs).
 * - After 30 minutes without input the recording pauses; the core starts it
 *   again with the visitor's next event (a new session by then).
 * - Never recorded: passwords and payment card fields (at every level,
 *   whatever an attribute says), canvas, video and audio, cross-origin
 *   iframes, anything inside `data-panel-block`. Fields that hold contact
 *   details, identity or bank numbers, one-time codes or hidden values are
 *   masked at every level too ({@link sensitiveInput}). Sensitive parameter
 *   values in the page's address are scrubbed ({@link scrubUrl}).
 */

import { record } from '@rrweb/record';
import type { eventWithTime, recordOptions } from 'rrweb';
import type { PanelRecorder, RecorderOptions } from './recorder-api';
import { scrubUrl } from './scrub';
import { nextSeq, SESSION_TIMEOUT_MS } from './storage';
import { MAX_BLOB_BYTES, MAX_SEQ, type ClientConfig } from './wire';

export type { PanelRecorder, RecorderFactory, RecorderOptions } from './recorder-api';

/** Send a chunk at least this often while events come in… */
export const CHUNK_MS = 10000;
/** …or once this many characters of events are waiting. */
export const CHUNK_CHARS = 64 * 1024;
/**
 * Browsers cap the bodies of `keepalive` requests in flight at 64 KiB per
 * page (the event batches share it), so larger chunks go without.
 */
export const KEEPALIVE_BYTES = 48 * 1024;

/** rrweb event types. */
const FULL_SNAPSHOT = 2;
const INCREMENTAL = 3;
const META = 4;
/** rrweb incremental sources that are the visitor doing something: mouse move, mouse interaction, scroll, input, touch. */
const INPUT_SOURCES = [1, 2, 3, 5, 6];

const BLOCK = '[data-panel-block]';
const MASK = '[data-panel-mask]';
const UNMASK = '[data-panel-unmask]';
/** Text typed into the page itself (rich text editors, chat boxes): masked like an input's value. */
const EDITABLE = '[contenteditable]:not([contenteditable="false"])';

/** What a masked password or sensitive field shows, whatever its length, so the length isn't recorded either. */
export const FIXED_MASK = '********';

/**
 * Every input's value goes through `maskInputFn`. rrweb's `maskAllInputs`
 * covers a fixed list of types that leaves out `hidden` and `file`; `input`
 * matches by tag name, so every type is covered (radios, checkboxes and
 * buttons record no value anyway).
 */
const MASK_EVERY_INPUT = { input: true, textarea: true, select: true, password: true } as recordOptions<eventWithTime>['maskInputOptions'];

/** Inside `data-panel-unmask`, and not inside a `data-panel-mask` within it. */
function unmasked(el: Element): boolean {
  const u = el.closest(UNMASK);
  const m = el.closest(MASK);
  return !!u && (!m || (m !== u && m.contains(u)));
}

/** The field's `autocomplete` tokens, lower-case (`section-x billing cc-number`). */
function autocompleteTokens(el: Element): string[] {
  return (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/);
}

/** The field's name, id, aria-label, placeholder and labels as lower-case words, each between single spaces. */
function fieldWords(el: Element): string {
  const parts = [el.getAttribute('name'), el.id, el.getAttribute('aria-label'), el.getAttribute('placeholder')];
  const labels = (el as HTMLInputElement).labels;
  if (labels) for (let i = 0; i < labels.length; i++) parts.push(labels[i].textContent);
  const text = parts.join(' ').replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2').toLowerCase();
  return ` ${text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
}

/**
 * Whether {@link fieldWords} hold one of these phrases. A phrase matches as
 * whole words, with or without the spaces between them (`card number`,
 * `cardnumber`); one ending in `*` also matches a longer last word
 * (`password*`: `passwords`).
 */
function hasPhrase(words: string, phrases: readonly string[]): boolean {
  return phrases.some((phrase) => {
    const prefix = phrase.endsWith('*');
    const text = prefix ? phrase.slice(0, -1) : phrase;
    return [text, text.replace(/ /g, '')].some((form) => words.includes(prefix ? ` ${form}` : ` ${form} `));
  });
}

const PASSWORD_WORDS = ['pass', 'password*', 'passwd', 'passcode', 'passphrase', 'pwd', 'wachtwoord*', 'mot de passe', 'contraseña', 'passwort*'];
const CARD_WORDS = [
  ...['number', 'num', 'nr', 'csc', 'cvc', 'cvv', 'exp'].map((w) => `cc ${w}`),
  ...['number', 'num', 'nr', 'no', 'cvc', 'cvv', 'code'].map((w) => `card ${w}`),
  'credit card*',
  'kaartnummer',
  'cvc*',
  'cvv*',
  'cvn',
  'csc',
];
const SENSITIVE_WORDS = [
  // Contact details and identity
  'e mail*', 'user name', 'phone*', 'telephone', 'tel', 'telefoon*', 'mobile', 'mobiel*', 'gsm',
  'passport*', 'paspoort*', 'birth*', 'bday', 'dob', 'geboortedatum',
  // Government and bank numbers
  'iban', 'bic', 'bsn', 'burgerservicenummer', 'sofinummer', 'ssn', 'social security', 'tax id',
  'account number', 'rekeningnummer', 'bank account', 'routing number', 'sort code',
  // Codes and secrets
  'pin', 'pincode', 'otp', 'totp', 'one time', '2fa', 'mfa', 'verification code', 'security code', 'sms code',
  'token', 'secret', 'api key',
];
const SENSITIVE_TYPES = /^(?:email|tel|hidden|file)$/;
const SENSITIVE_AUTOCOMPLETE = /^(?:email|tel(?:-.*)?|username|one-time-code|bday(?:-.*)?)$/;

/** A password or payment card field: never recorded, not even inside `data-panel-unmask`. */
export function neverShown(el: Element, words = fieldWords(el)): boolean {
  return (
    (el as HTMLInputElement).type === 'password' ||
    el.hasAttribute('data-rr-is-password') ||
    autocompleteTokens(el).some((t) => t === 'current-password' || t === 'new-password' || t.indexOf('cc-') === 0) ||
    hasPhrase(words, PASSWORD_WORDS) ||
    hasPhrase(words, CARD_WORDS)
  );
}

/**
 * A field that holds personal data: an email address, phone number, user
 * name, IBAN, BSN or other identity number, a one-time code, a birth date, a
 * hidden or file field, or a password or card field. Masked at every level,
 * relaxed included; only `data-panel-unmask` shows one (never a password or
 * card field). Told by its type, `autocomplete`, `inputmode`, and the words
 * in its name, id, labels, aria-label and placeholder.
 */
export function sensitiveInput(el: Element, words = fieldWords(el)): boolean {
  return neverShown(el, words) || personalData(el, words);
}

/** {@link sensitiveInput} short of passwords and card fields. */
function personalData(el: Element, words: string): boolean {
  return (
    SENSITIVE_TYPES.test(((el as HTMLInputElement).type || '').toLowerCase()) ||
    autocompleteTokens(el).some((t) => SENSITIVE_AUTOCOMPLETE.test(t)) ||
    /^(?:email|tel)$/.test((el.getAttribute('inputmode') || '').toLowerCase()) ||
    hasPhrase(words, SENSITIVE_WORDS)
  );
}

/** How an input's value is recorded at this level: as typed, as stars of its length, or as {@link FIXED_MASK}. */
function inputMode(el: Element, level: ClientConfig['maskingLevel']): 'shown' | 'stars' | 'fixed' {
  const words = fieldWords(el);
  if (neverShown(el, words)) return 'fixed';
  if (personalData(el, words)) return unmasked(el) ? 'shown' : 'fixed';
  if (level !== 'relaxed') return unmasked(el) ? 'shown' : 'stars';
  // Relaxed: fields marked sensitive still are masked.
  return !el.closest(MASK) || unmasked(el) ? 'shown' : 'stars';
}

/** Whether an input's value may be recorded at this level. Passwords and card fields never are. */
export function inputVisible(el: Element | null, level: ClientConfig['maskingLevel']): boolean {
  return !!el && inputMode(el, level) === 'shown';
}

/** An input's value as recorded at this level. */
export function maskInput(text: string, el: Element | null, level: ClientConfig['maskingLevel']): string {
  if (!text) return text;
  const mode = el ? inputMode(el, level) : 'fixed';
  if (mode === 'shown') return text;
  return mode === 'fixed' ? FIXED_MASK : '*'.repeat(text.length);
}

/** The elements whose text is masked at this level. */
function maskedTextSelector(level: ClientConfig['maskingLevel']): string {
  if (level === 'balanced') return `${MASK},${EDITABLE}`;
  return level === 'relaxed' ? MASK : '*';
}

const stars = (text: string): string => text.replace(/\S/g, '*');

/**
 * rrweb's options for a masking level:
 * - strict: all text and every input masked, images blocked;
 * - balanced: every input and editable text masked, page text visible;
 * - relaxed: passwords, card fields, sensitive fields ({@link sensitiveInput})
 *   and fields marked sensitive masked.
 * `data-panel-mask` masks text and inputs inside it, `data-panel-unmask`
 * shows them (never a password or card field), `data-panel-block` leaves the
 * element out (an empty box of the same size).
 */
export function recordingOptions(level: ClientConfig['maskingLevel']): recordOptions<eventWithTime> {
  const strict = level !== 'balanced' && level !== 'relaxed';
  const inputLevel = strict ? 'strict' : level;
  return {
    blockSelector: `${BLOCK},video,audio${strict ? ',img,picture,image' : ''}`,
    maskTextSelector: maskedTextSelector(level),
    maskTextFn: (text, el) => (el && unmasked(el) ? text : stars(text)),
    maskInputOptions: MASK_EVERY_INPUT,
    maskInputFn: (text, el) => maskInput(text, el, inputLevel),
    recordCanvas: false,
    recordCrossOriginIframes: false,
    collectFonts: false,
    inlineImages: false,
    slimDOMOptions: true,
    sampling: { scroll: 150, media: 800, input: 'last' },
  };
}

/** Gzip with the browser's CompressionStream. */
export async function gzip(text: string): Promise<ArrayBuffer> {
  const stream = new CompressionStream('gzip');
  const writer = stream.writable.getWriter();
  writer.write(new TextEncoder().encode(text)).catch(() => undefined);
  writer.close().catch(() => undefined);
  return new Response(stream.readable).arrayBuffer();
}

interface Item {
  /** The event's JSON. */
  j: string;
  /** Its time. */
  t: number;
  /** A full snapshot. */
  f: boolean;
}

export function createRecorder(options: RecorderOptions): PanelRecorder {
  const { host, token } = options;
  const warn = (...args: unknown[]): void => {
    if (options.debug) console.warn('[weldpanel]', ...args);
  };
  const rrwebOptions = recordingOptions(options.maskingLevel);
  const q = encodeURIComponent;

  /** The session being recorded; null once the core stops the recording. */
  let session: string | null = null;
  /** rrweb's stop function while it runs. */
  let stopRrweb: (() => void) | undefined;
  let buffer: Item[] = [];
  let chars = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastInput = 0;
  /** Chunks go out one after the other, so their numbers follow the events' order. */
  let sending: Promise<void> = Promise.resolve();
  /** Set while {@link snapshot} waits for a full snapshot. */
  let onFullSnapshot: ((e: eventWithTime) => void) | null = null;
  /** This page can't be recorded (a full snapshot too big to send, or the session's chunk numbers ran out). */
  let broken = false;

  function send(url: string, body: ArrayBuffer): Promise<void> {
    const init = (keepalive: boolean): RequestInit => ({
      method: 'POST',
      body,
      keepalive,
      credentials: 'omit',
      headers: { 'Content-Type': 'text/plain' },
    });
    const small = body.byteLength <= KEEPALIVE_BYTES;
    return fetch(url, init(small)).then(
      () => undefined,
      // keepalive's quota may be used up by other requests: one more go without it.
      () => (small ? fetch(url, init(false)).then(() => undefined, () => warn('recording chunk not sent')) : warn('recording chunk not sent')),
    );
  }

  /** Compress and send `items` as one chunk, halving it while it is over the size limit. */
  async function upload(sessionId: string, items: Item[]): Promise<void> {
    const body = await gzip(`[${items.map((i) => i.j).join(',')}]`);
    if (body.byteLength > MAX_BLOB_BYTES) {
      if (items.length > 1) {
        const half = items.length >> 1;
        await upload(sessionId, items.slice(0, half));
        return upload(sessionId, items.slice(half));
      }
      warn('recording event too large to send');
      // Without its full snapshot the rest of this page's recording can't be replayed.
      if (items[0].f) halt();
      return;
    }
    const seq = nextSeq(token, sessionId);
    if (seq > MAX_SEQ) return halt();
    const full = items.some((i) => i.f) ? 1 : 0;
    const url = `${host}/r?t=${q(token)}&s=${q(sessionId)}&q=${seq}&a=${items[0].t}&b=${items[items.length - 1].t}&f=${full}`;
    return send(url, body);
  }

  /** Send what is buffered. */
  function flush(): void {
    clearTimeout(timer);
    timer = undefined;
    const items = buffer;
    const sessionId = session;
    buffer = [];
    chars = 0;
    if (!items.length || !sessionId) return;
    sending = sending.then(() => upload(sessionId, items)).catch((err) => warn(err));
  }

  function emit(e: eventWithTime): void {
    if (onFullSnapshot && e.type === FULL_SNAPSHOT) onFullSnapshot(e);
    // A snapshot-only run of rrweb (see snapshot()) records nothing.
    if (!stopRrweb || !session) return;
    if (e.type === META) {
      // The page's address, as events send it: without sensitive parameter values.
      const data = e.data as { href?: unknown };
      if (typeof data.href === 'string') data.href = scrubUrl(data.href);
      // Meta comes right before a full snapshot: start a new chunk with them.
      if (buffer.length) flush();
    }
    const j = JSON.stringify(e);
    buffer.push({ j, t: e.timestamp, f: e.type === FULL_SNAPSHOT });
    chars += j.length;
    if (e.type === INCREMENTAL && INPUT_SOURCES.indexOf((e.data as { source: number }).source) >= 0) lastInput = e.timestamp;
    if (e.timestamp - lastInput > SESSION_TIMEOUT_MS) pause();
    else if (chars >= CHUNK_CHARS) flush();
    else if (!timer) timer = setTimeout(flush, CHUNK_MS);
  }

  function begin(): void {
    if (stopRrweb || !session || broken || document.visibilityState === 'hidden') return;
    lastInput = Date.now();
    // The handle is set before rrweb runs: it emits the full snapshot synchronously.
    stopRrweb = () => undefined;
    try {
      stopRrweb = record({ ...rrwebOptions, emit }) || undefined;
    } catch (err) {
      stopRrweb = undefined;
      warn(err);
    }
  }

  /** Stop rrweb and send what it recorded; {@link begin} starts it again. */
  function pause(): void {
    const stop = stopRrweb;
    stopRrweb = undefined;
    if (stop) {
      try {
        stop();
      } catch (err) {
        warn(err);
      }
    }
    flush();
  }

  function halt(): void {
    broken = true;
    pause();
  }

  function onVisibility(): void {
    if (document.visibilityState === 'hidden') pause();
    else begin();
  }
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pagehide', pause);

  return {
    start(sessionId) {
      if (session !== sessionId) {
        // The old session's chunks leave under its id; the new one starts with a full snapshot.
        pause();
        session = sessionId;
        broken = false;
      }
      begin();
    },
    stop() {
      pause();
      session = null;
    },
    snapshot(pageGroupId, deviceClass) {
      let full: eventWithTime | null = null;
      onFullSnapshot = (e) => {
        full = e;
      };
      try {
        if (stopRrweb) {
          // Recording already: rrweb takes one more, which the recording keeps too.
          record.takeFullSnapshot();
        } else {
          const stop = record({ ...rrwebOptions, emit });
          if (stop) stop();
        }
      } catch (err) {
        warn(err);
      } finally {
        onFullSnapshot = null;
      }
      const event: eventWithTime | null = full;
      if (!event) return Promise.resolve();
      return gzip(JSON.stringify(event)).then((body) =>
        body.byteLength > MAX_BLOB_BYTES
          ? warn('snapshot too large to send')
          : send(`${host}/snap?t=${q(token)}&g=${q(pageGroupId)}&d=${deviceClass}`, body),
      );
    },
  };
}
