// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PasskeyContext } from '../lib/protocol';
import { CLICK_DELAY_MS } from './guard';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NONCE = 'fedcba9876543210fedcba9876543210';

interface Message {
  type: string;
  [key: string]: unknown;
}

/** What the worker answers per message type: an envelope, or a promise of one. */
let replies: Record<string, (message: Message) => unknown>;
const sendMessage = vi.fn((message: Message) => {
  const reply = replies[message.type];
  return Promise.resolve(reply ? reply(message) : { ok: false, error: { code: 'unexpected' } });
});

const ok = (value: unknown) => ({ ok: true, value });
const failure = { ok: false, error: { code: 'boom' } };

/** IntersectionObserver v2, as far as the click guard uses it. */
class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observe = vi.fn();
  readonly disconnect = vi.fn();
  constructor(readonly callback: (entries: Array<{ isIntersecting: boolean; isVisible: boolean }>) => void) {
    FakeIntersectionObserver.instances.push(this);
  }
}

class FakeIntersectionObserverEntry {}
Object.defineProperty(FakeIntersectionObserverEntry.prototype, 'isVisible', { value: false });

const PICK: PasskeyContext = {
  mode: 'pick',
  rpId: 'example.com',
  passkeys: [
    { id: 'wpk_1', itemTitle: 'Example ID', userName: 'ada@example.com', userDisplayName: 'Ada' },
    { id: 'wpk_2', itemTitle: 'Example (work)', userName: 'ada@work.example', userDisplayName: null },
  ],
};

const SAVE: PasskeyContext = {
  mode: 'save',
  rpId: 'example.com',
  rpName: 'Example',
  userName: 'ada@example.com',
  userDisplayName: 'Ada',
  ownSignInServer: false,
  exists: false,
  vaults: [
    { id: 'vault_personal', name: 'Ada', personal: true },
    { id: 'vault_team', name: 'Team', personal: false },
  ],
  logins: [{ id: 'item_1', vaultId: 'vault_team', title: 'Example ID', username: 'ada@example.com' }],
};

let root: Root | null = null;

/** Let the worker's answers (a few promise hops) land. */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
}

async function mount(mode: 'pick' | 'save' = 'pick'): Promise<void> {
  window.location.hash = `#n=${NONCE}&m=${mode}`;
  vi.resetModules();
  const { Passkey } = await import('./Passkey');
  const container = document.createElement('div');
  document.body.append(container);
  const created = createRoot(container);
  root = created;
  await act(async () => created.render(<Passkey />));
  await settle();
}

/** The dialog is visible, uncovered, for longer than the click delay. */
async function showFrame(): Promise<void> {
  await act(async () => {
    for (const observer of FakeIntersectionObserver.instances) {
      observer.callback([{ isIntersecting: true, isVisible: true }]);
    }
  });
  await act(async () => {
    vi.advanceTimersByTime(CLICK_DELAY_MS);
  });
}

/** jsdom marks every dispatched event untrusted; flip it, as a person's click would be. */
async function trustedClick(element: Element): Promise<void> {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true });
  const impl = Object.getOwnPropertySymbols(event).find((symbol) => symbol.description === 'impl');
  if (!impl) throw new Error('jsdom keeps no event implementation');
  const trust = () => {
    (Reflect.get(event, impl) as { isTrusted: boolean }).isTrusted = true;
  };
  window.addEventListener('click', trust, { capture: true, once: true });
  await act(async () => {
    element.dispatchEvent(event);
  });
  await settle();
}

async function click(element: Element): Promise<void> {
  await act(async () => (element as HTMLElement).click());
  await settle();
}

async function press(key: string): Promise<void> {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
  await settle();
}

function text(): string {
  return document.body.textContent ?? '';
}

function button(name: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll('button')).find((candidate) => candidate.textContent === name);
  if (!found) throw new Error(`no button ${name}`);
  return found;
}

function iconButton(label: string): HTMLButtonElement {
  const found = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!found) throw new Error(`no icon button ${label}`);
  return found;
}

function status(): string {
  return document.querySelector('output[aria-live]')?.textContent ?? '';
}

function sent(type: string): Message[] {
  return sendMessage.mock.calls.map(([message]) => message).filter((message) => message.type === type);
}

function buttonContaining(name: string): HTMLButtonElement {
  const found = Array.from(document.querySelectorAll('button')).find((candidate) => candidate.textContent?.includes(name));
  if (!found) throw new Error(`no button with ${name}`);
  return found;
}

beforeEach(() => {
  FakeIntersectionObserver.instances = [];
  replies = {
    'passkey:init': () => ok(PICK),
    'passkey:use': () => ok({ ok: true }),
    'passkey:save': () => ok({ ok: true }),
    'passkey:reverify': () => ok({ ok: true }),
    'passkey:native': () => ok({ ok: true }),
    'passkey:cancel': () => ok({ ok: true }),
  };
  sendMessage.mockClear();
  vi.stubGlobal('chrome', { runtime: { id: 'weldpass', sendMessage } });
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  vi.stubGlobal('IntersectionObserverEntry', FakeIntersectionObserverEntry);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});

afterEach(async () => {
  const mounted = root;
  root = null;
  if (mounted) await act(async () => mounted.unmount());
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Passkey: signing in', () => {
  it("lists WeldPass's passkeys for the site, with the frame's nonce", async () => {
    await mount();
    expect(sent('passkey:init')).toEqual([{ type: 'passkey:init', nonce: NONCE }]);
    expect(text()).toContain('Sign in to example.com with a passkey');
    expect(text()).toContain('ada@example.com (Ada)');
    expect(text()).toContain('Example (work)');
    // The dialog opened from the person's click on the site: focus is on the first passkey.
    expect(document.activeElement?.textContent).toContain('ada@example.com (Ada)');
  });

  it('uses a passkey only on a trusted click once the dialog has been visible a moment', async () => {
    await mount();
    await trustedClick(buttonContaining('ada@example.com (Ada)'));
    expect(sent('passkey:use')).toEqual([]);
    await showFrame();
    await click(buttonContaining('ada@example.com (Ada)'));
    expect(sent('passkey:use')).toEqual([]);
    await trustedClick(buttonContaining('ada@example.com (Ada)'));
    expect(sent('passkey:use')).toEqual([{ type: 'passkey:use', nonce: NONCE, passkeyId: 'wpk_1' }]);
  });

  it('has the person confirm at the sign-in server when the site wants it, then signs in', async () => {
    let calls = 0;
    replies['passkey:use'] = () => ok(++calls === 1 ? { ok: false, reason: 'reverify' } : { ok: true });
    await mount();
    await showFrame();
    await trustedClick(buttonContaining('Example (work)'));
    expect(text()).toContain("This site asks WeldPass to confirm it's you.");
    await trustedClick(button("Confirm it's you"));
    expect(sent('passkey:reverify')).toEqual([{ type: 'passkey:reverify', nonce: NONCE }]);
    expect(sent('passkey:use')).toEqual([
      { type: 'passkey:use', nonce: NONCE, passkeyId: 'wpk_2' },
      { type: 'passkey:use', nonce: NONCE, passkeyId: 'wpk_2' },
    ]);
  });

  it('says so when the confirmation did not happen', async () => {
    replies['passkey:use'] = () => ok({ ok: false, reason: 'reverify' });
    replies['passkey:reverify'] = () => ok({ ok: false, reason: 'cancelled' });
    await mount();
    await showFrame();
    await trustedClick(buttonContaining('Example (work)'));
    await trustedClick(button("Confirm it's you"));
    expect(status()).toBe('Not confirmed. Try again.');
  });

  it('hands over to the browser or closes without the click guard', async () => {
    await mount();
    await click(button('Use another device or security key'));
    expect(sent('passkey:native')).toEqual([{ type: 'passkey:native', nonce: NONCE }]);
    await press('Escape');
    expect(sent('passkey:cancel')).toEqual([{ type: 'passkey:cancel', nonce: NONCE, exists: false }]);
    await click(iconButton('Cancel'));
    expect(sent('passkey:cancel')).toHaveLength(2);
  });

  it('says the request ended when the worker no longer knows it', async () => {
    replies['passkey:init'] = () => ok(null);
    await mount();
    expect(text()).toContain('This request has ended.');
  });
});

describe('Passkey: saving', () => {
  it("adds the passkey to a saved login of the site by default", async () => {
    replies['passkey:init'] = () => ok(SAVE);
    await mount('save');
    expect(text()).toContain('Save a passkey for example.com?');
    expect(text()).toContain('ada@example.com (Ada)');
    expect(text()).not.toContain('WeldSuite sign-in');
    await showFrame();
    await trustedClick(buttonContaining('Save passkey'));
    expect(sent('passkey:save')).toEqual([
      { type: 'passkey:save', nonce: NONCE, vaultId: 'vault_team', itemId: 'item_1' },
    ]);
  });

  it('saves on a new login in the vault the person picks', async () => {
    replies['passkey:init'] = () => ok(SAVE);
    await mount('save');
    await showFrame();
    await click(document.querySelector<HTMLInputElement>('input[value="new"]')!);
    const vault = document.querySelector<HTMLSelectElement>('select')!;
    expect(vault.value).toBe('vault_personal');
    await act(async () => {
      vault.value = 'vault_team';
      vault.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await trustedClick(buttonContaining('Save passkey'));
    expect(sent('passkey:save')).toEqual([{ type: 'passkey:save', nonce: NONCE, vaultId: 'vault_team', itemId: null }]);
  });

  it("warns about a passkey for WeldPass's own sign-in server", async () => {
    replies['passkey:init'] = () => ok({ ...SAVE, ownSignInServer: true });
    await mount('save');
    expect(text()).toContain('This passkey is for your WeldSuite sign-in.');
  });

  it('shows that WeldPass already has the passkey, and tells the site only when acknowledged', async () => {
    replies['passkey:init'] = () => ok({ ...SAVE, exists: true });
    await mount('save');
    expect(text()).toContain('WeldPass already has a passkey for this account.');
    await click(button('Got it'));
    expect(sent('passkey:cancel')).toEqual([{ type: 'passkey:cancel', nonce: NONCE, exists: true }]);
  });

  it('switches to the notice when the server finds the passkey exists', async () => {
    replies['passkey:init'] = () => ok(SAVE);
    replies['passkey:save'] = () => ok({ ok: false, reason: 'exists' });
    await mount('save');
    await showFrame();
    await trustedClick(buttonContaining('Save passkey'));
    expect(text()).toContain('WeldPass already has a passkey for this account.');
  });

  it('reports a failure in words', async () => {
    replies['passkey:init'] = () => ok(SAVE);
    replies['passkey:save'] = () => failure;
    await mount('save');
    await showFrame();
    await trustedClick(buttonContaining('Save passkey'));
    expect(status()).toBe('Something went wrong. Try again.');
  });
});
