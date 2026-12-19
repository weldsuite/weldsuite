/**
 * The content script (ADR PASS-009): on `https://*` and `http://localhost`
 * pages, in every frame.
 *
 * What it does:
 * - shows the WeldPass icon in login, sign-up and one-time-code fields, and
 *   opens the inline menu (an extension page in an iframe) from it;
 * - fills what the worker sends after a pick in that menu, for this frame
 *   only, after checking the frame's origin and the fill policy itself;
 * - hands a submitted login to the worker for the save bar, and keeps
 *   nothing of it;
 * - shows the save bar (an extension page in an iframe) in the top frame;
 * - relays the page's passkey requests (ADR PASS-013) between the page
 *   script (`passkey-page.js`, in the page's own world) and the worker, and
 *   shows the passkey dialog (an extension page in an iframe) when asked.
 *
 * What it can't do: ask for a password. No message it may send reveals one.
 * Nor can it use or save a passkey: that takes a click in the extension's own
 * dialog or menu.
 */

import { evaluateFill, pageContext } from '../lib/fill-policy';
import { t } from '../lib/i18n';
import {
  CONTENT_SOURCE,
  PAGE_SOURCE,
  PASSKEY_START_TIMEOUT_MS,
  type ContentToPage,
  type PasskeyResultJson,
} from '../lib/passkey-wire';
import type { ContentRequest, ContentResponses, Envelope, FrameCommand, FrameResult } from '../lib/protocol';
import { loginFields, scopeOf, submittedLogin, type LoginFields, type Scope } from './detect';
import { fillLogin, fillNewPasswords, fillOtp } from './fill';
import { FieldIcon, MenuFrame, PasskeyFrame, PromptFrame } from './overlay';

declare global {
  // eslint-disable-next-line no-var
  var __weldpassTeardown: (() => void) | undefined;
}

// A reinstalled or updated extension injects again into open tabs; the old
// copy is orphaned and steps aside.
globalThis.__weldpassTeardown?.();

const extensionId = chrome.runtime.id;
const controller = new AbortController();
const listen = { capture: true, signal: controller.signal } as const;
const isTop = window.top === window;

let inline = false;
let helloAt = 0;
let menu: MenuFrame | null = null;
/** A field the person clicked before it had focus: open its menu once the icon is there. */
let clicked: HTMLInputElement | null = null;
let prompt: PromptFrame | null = null;
/** The page's open passkey request: one per document, a newer one replaces it. */
let passkey: { requestId: string; frame: PasskeyFrame | null } | null = null;
const lastCapture = new WeakMap<Scope, number>();

const icon = new FieldIcon(t('inlineOpen'), (keyboard) => void openMenu(keyboard));

function teardown(): void {
  controller.abort();
  icon.hide();
  menu?.remove();
  prompt?.remove();
  menu = null;
  prompt = null;
  // An orphaned copy can't finish the page's request: the browser takes it.
  if (passkey) settlePasskey(passkey.requestId, { kind: 'native' });
  chrome.runtime.onMessage.removeListener(onCommand);
}
globalThis.__weldpassTeardown = teardown;

async function send<K extends ContentRequest['type']>(
  message: Extract<ContentRequest, { type: K }>,
): Promise<ContentResponses[K] | null> {
  try {
    const envelope = (await chrome.runtime.sendMessage(message)) as Envelope<ContentResponses[K]> | undefined;
    return envelope?.ok ? envelope.value : null;
  } catch {
    // The extension was reloaded or removed: this copy is orphaned.
    if (!chrome.runtime?.id) teardown();
    return null;
  }
}

async function inlineAllowed(): Promise<boolean> {
  if (Date.now() - helloAt < 5000) return inline;
  helloAt = Date.now();
  inline = (await send({ type: 'content:hello' }))?.inline ?? false;
  return inline;
}

/** The input an event really happened on, inside open shadow roots too. */
function inputOf(event: Event): HTMLInputElement | null {
  const target = event.composedPath()[0];
  return target instanceof HTMLInputElement ? target : null;
}

function ours(event: Event): boolean {
  const path = event.composedPath();
  return [icon, menu, prompt, passkey?.frame].some((layer) => layer != null && path.includes(layer.host));
}

function topOrigin(): string | null {
  if (isTop) return location.origin;
  const ancestors = location.ancestorOrigins;
  return ancestors && ancestors.length > 0 ? (ancestors[ancestors.length - 1] ?? null) : null;
}

// ── the icon and the menu ───────────────────────────────────────────────────

function onFocus(event: FocusEvent): void {
  if (ours(event)) return;
  void considerField(inputOf(event));
}

async function considerField(input: HTMLInputElement | null): Promise<void> {
  const fields = input ? loginFields(input) : null;
  if (!input || !fields) {
    icon.hide();
    closeMenu();
    return;
  }
  if (menu && menu.field !== input) closeMenu();
  if (!(await inlineAllowed())) return;
  // Focus may have moved on while the worker answered (`:focus` matches inside shadow roots too).
  if (!input.matches(':focus')) return;
  icon.show(input);
  if (clicked === input && input.value === '') void openMenu(false);
  clicked = null;
}

async function openMenu(keyboard: boolean): Promise<void> {
  const field = icon.field;
  if (!field || menu) return;
  const fields = loginFields(field);
  if (!fields) return;
  const opened = await send({
    type: 'content:menu-open',
    field: { kind: fields.kind, hasPassword: fields.hasPassword, hasUsername: fields.hasUsername },
    topOrigin: topOrigin(),
  });
  if (!opened || menu || icon.field !== field) return;
  menu = new MenuFrame(opened.nonce, fields.kind, field, keyboard, t('inlineMenuTitle'));
}

function closeMenu(): void {
  if (!menu) return;
  const { nonce } = menu;
  menu.remove();
  menu = null;
  void send({ type: 'content:menu-closed', nonce });
}

function onPointerDown(event: PointerEvent): void {
  if (!event.isTrusted || ours(event)) return;
  const input = inputOf(event);
  if (menu && input !== menu.field) closeMenu();
  // A click in an empty login field opens the menu, as a browser's own autofill does.
  if (input && input === icon.field && input.value === '' && !menu) void openMenu(false);
  else clicked = input;
}

function onKeyDown(event: KeyboardEvent): void {
  if (!event.isTrusted) return;
  if (event.key === 'Escape' && menu) {
    closeMenu();
    return;
  }
  const input = inputOf(event);
  if (event.key === 'ArrowDown' && event.altKey && input && input === icon.field) {
    event.preventDefault();
    void openMenu(true);
    return;
  }
  if (event.key === 'Enter' && input?.type === 'password' && input.value) captureFrom(scopeOf(input));
}

function onInput(event: Event): void {
  // Typing means the person is filling it in themselves.
  if (event.isTrusted && inputOf(event) === menu?.field) closeMenu();
}

let frame = 0;
function reposition(): void {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    icon.reposition();
    if (menu && !menu.reposition()) closeMenu();
    prompt?.reposition();
    passkey?.frame?.reposition();
  });
}

// ── capturing a submitted login (2C) ────────────────────────────────────────

function captureFrom(scope: Scope): void {
  const last = lastCapture.get(scope) ?? 0;
  if (Date.now() - last < 1500) return;
  const login = submittedLogin(scope);
  if (!login) return;
  lastCapture.set(scope, Date.now());
  // Handed over and dropped: this frame keeps no copy.
  void send({ type: 'content:capture', username: login.username, password: login.password });
}

function onSubmit(event: Event): void {
  const form = event.composedPath()[0];
  if (form instanceof HTMLFormElement) captureFrom(form);
}

const SUBMIT_TEXT = /log ?in|sign ?in|sign ?up|register|continue|next|submit|save|aanmelden|inloggen|registreren|doorgaan|volgende|opslaan/i;

function isButton(node: EventTarget): node is HTMLElement {
  if (node instanceof HTMLButtonElement) return true;
  if (node instanceof HTMLInputElement) return node.type === 'submit' || node.type === 'button';
  return node instanceof HTMLElement && node.getAttribute('role') === 'button';
}

/** Sign-ins that never submit a form (a button and a fetch) are caught at the click. */
function onClick(event: MouseEvent): void {
  if (!event.isTrusted || ours(event)) return;
  const button = event.composedPath().find(isButton);
  if (!button) return;
  const form = (button as HTMLButtonElement).form ?? null;
  // A form's submit button: the submit event follows.
  if (form && (button as HTMLButtonElement).type === 'submit') return;
  // Any other button counts by what it says. Outside a form, a <button> is
  // "submit" by default without submitting anything, so its type says nothing.
  const text = `${button.textContent ?? ''} ${(button as HTMLInputElement).value ?? ''} ${button.getAttribute('aria-label') ?? ''}`;
  if (!SUBMIT_TEXT.test(text)) return;
  const root = button.getRootNode();
  captureFrom(form ?? (root instanceof ShadowRoot ? root : document));
}

// ── the save bar ────────────────────────────────────────────────────────────

async function checkPrompt(): Promise<void> {
  if (!isTop || prompt) return;
  const pending = await send({ type: 'content:prompt-check' });
  if (!pending || prompt) return;
  prompt = new PromptFrame(pending.nonce, t('promptTitle'));
}

// ── passkeys (PASS-013) ─────────────────────────────────────────────────────

/** To the page script in this window only (`/`: this origin). */
/** Whether WeldPass answers passkeys in this document, asked once: frames never, as the worker answers top frames only. */
let passkeysOffered: Promise<boolean> | null = null;

/** Tells the page script this script is there, and whether WeldPass answers passkeys here. */
async function sayReady(): Promise<void> {
  passkeysOffered ??= isTop
    ? send({ type: 'content:hello' }).then((answer) => answer?.passkeys ?? false)
    : Promise.resolve(false);
  toPage({ source: CONTENT_SOURCE, type: 'ready', passkeys: await passkeysOffered });
}

function toPage(message: ContentToPage): void {
  window.postMessage(message, '/');
}

const LATE = Symbol('late');

/** `promise`'s value, or `LATE` once `ms` have passed without one. */
async function beforeDeadline<T>(promise: Promise<T>, ms: number): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => resolve(LATE), ms);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function settlePasskey(requestId: string, result: PasskeyResultJson): boolean {
  if (passkey?.requestId !== requestId) return false;
  passkey.frame?.remove();
  passkey = null;
  toPage({ source: CONTENT_SOURCE, type: 'result', id: requestId, result });
  return true;
}

async function passkeyRequest(requestId: string, request: unknown): Promise<void> {
  if (passkey) {
    const old = passkey.requestId;
    settlePasskey(old, { kind: 'error', name: 'AbortError' });
    void send({ type: 'content:passkey-abort', requestId: old });
  }
  passkey = { requestId, frame: null };
  const answer = send({ type: 'content:passkey-request', requestId, request });
  const start = await beforeDeadline(answer, PASSKEY_START_TIMEOUT_MS);
  if (start === LATE) {
    // The browser takes it. Once the worker does answer, it forgets what it
    // registered for this request.
    if (settlePasskey(requestId, { kind: 'native' })) {
      void answer.then(() => send({ type: 'content:passkey-abort', requestId }));
    }
    return;
  }
  // Aborted, or replaced, while the worker answered.
  if (passkey?.requestId !== requestId) return;
  if (!start || start.action === 'native') {
    settlePasskey(requestId, { kind: 'native' });
  } else if (start.action === 'frame') {
    passkey.frame = new PasskeyFrame(start.nonce, start.mode, t('passkeyFrameTitle'));
  } else {
    // The site's autofill flow: WeldPass's passkeys show in the inline menu,
    // the browser's own suggestions beside them; the page takes the first answer.
    toPage({ source: CONTENT_SOURCE, type: 'result', id: requestId, result: { kind: 'race' } });
  }
}

function passkeyAbort(requestId: string): void {
  if (passkey?.requestId !== requestId) return;
  passkey.frame?.remove();
  passkey = null;
  void send({ type: 'content:passkey-abort', requestId });
}

/** The page script, in this window's own world: only messages this window posted. */
function onPageMessage(event: MessageEvent): void {
  // Only this document's own page script, posting to itself.
  if (event.source !== window || event.origin !== location.origin) return;
  const data: unknown = event.data;
  if (typeof data !== 'object' || data === null || (data as { source?: unknown }).source !== PAGE_SOURCE) return;
  const message = data as { type?: unknown; id?: unknown; request?: unknown };
  if (message.type === 'hello') {
    void sayReady();
    return;
  }
  if (typeof message.id !== 'string' || message.id.length > 64) return;
  if (message.type === 'request') void passkeyRequest(message.id, message.request);
  else if (message.type === 'abort') passkeyAbort(message.id);
}

// ── commands from the worker ────────────────────────────────────────────────

function sameOrigin(expected: string): boolean {
  return location.origin !== 'null' && location.origin === expected;
}

function fieldsForMenu(): LoginFields | null {
  return menu?.field.isConnected ? loginFields(menu.field) : null;
}

/** A fill is for the open menu only, in the document the worker checked. */
function fillRefusal(command: { nonce: string; expectedOrigin: string }): FrameResult | null {
  if (command.nonce !== menu?.nonce) return { status: 'refused' };
  if (!sameOrigin(command.expectedOrigin)) return { status: 'origin-mismatch' };
  return null;
}

const filledResult = (filled: number): FrameResult =>
  filled > 0 ? { status: 'filled', fields: filled } : { status: 'no-fields' };

function fillSaved(command: Extract<FrameCommand, { type: 'fill:login' | 'fill:otp' }>): FrameResult {
  const refusal = fillRefusal(command);
  if (refusal) return refusal;
  // The fill policy again, in the frame, on the frame's own URL.
  if (!evaluateFill({ host: command.itemHost }, location.href).ok) return { status: 'refused' };
  const fields = fieldsForMenu();
  if (!fields) return { status: 'no-fields' };
  return filledResult(
    command.type === 'fill:login'
      ? fillLogin(fields, command.username, command.password, command.customFields ?? [])
      : fillOtp(fields, command.code),
  );
}

function fillGenerated(command: Extract<FrameCommand, { type: 'fill:new-password' }>): FrameResult {
  const refusal = fillRefusal(command);
  if (refusal) return refusal;
  if (!pageContext(location.href).ok) return { status: 'refused' };
  const fields = fieldsForMenu();
  return filledResult(fields ? fillNewPasswords(fields, command.password) : 0);
}

function handle(command: FrameCommand): FrameResult {
  switch (command.type) {
    case 'fill:login':
    case 'fill:otp':
      return fillSaved(command);
    case 'fill:new-password':
      return fillGenerated(command);
    case 'menu:remove':
      if (menu?.nonce === command.nonce) {
        menu.remove();
        menu = null;
      }
      return { status: 'ok' };
    case 'prompt:remove':
      if (prompt?.nonce === command.nonce) {
        prompt.remove();
        prompt = null;
      }
      return { status: 'ok' };
    case 'prompt:poke':
      void checkPrompt();
      return { status: 'ok' };
    case 'passkey:result':
      return settlePasskey(command.requestId, command.result) ? { status: 'delivered' } : { status: 'refused' };
  }
}

/** Answered at once, so the channel needn't stay open. */
function onCommand(
  message: unknown,
  sender: chrome.runtime.MessageSender,
  sendResponse: (result: FrameResult) => void,
): void {
  // Only the worker: it has no tab. Another frame's content script has one.
  if (sender.id !== extensionId || sender.tab) return;
  if (typeof message !== 'object' || message === null || typeof (message as { type?: unknown }).type !== 'string') {
    return;
  }
  sendResponse(handle(message as FrameCommand));
}

chrome.runtime.onMessage.addListener(onCommand);
document.addEventListener('focusin', onFocus, listen);
document.addEventListener('pointerdown', onPointerDown, listen);
document.addEventListener('keydown', onKeyDown, listen);
document.addEventListener('input', onInput, listen);
document.addEventListener('submit', onSubmit, listen);
document.addEventListener('click', onClick, listen);
window.addEventListener('scroll', reposition, { capture: true, passive: true, signal: controller.signal });
window.addEventListener('resize', reposition, { passive: true, signal: controller.signal });
window.addEventListener('message', onPageMessage, { signal: controller.signal });
// The page script may have asked before this script arrived (`document_idle`).
void sayReady();

if (isTop) void checkPrompt();
// A field that already has focus when the script arrives (autofocus).
if (document.activeElement instanceof HTMLInputElement) void considerField(document.activeElement);
