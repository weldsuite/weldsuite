import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WeldSDK } from './WeldSDK';

const WIDGET_ORIGIN = 'https://widget.example.com';

let sdk: WeldSDK;

function frame(title: string): HTMLIFrameElement {
  const element = document.querySelector<HTMLIFrameElement>(`iframe[title="${title}"]`);
  if (!element?.contentWindow) throw new Error(`${title} iframe missing`);
  return element;
}

/** A message as the browser delivers it to the host page's window. */
function post(data: unknown, origin: string, source: Window | null): void {
  window.dispatchEvent(new MessageEvent('message', { data, origin, source }));
}

function ready(iframe: 'launcher' | 'widget'): void {
  const id = `weld:ready_${Date.now()}_${iframe}`;
  post({ type: 'weld:ready', origin: iframe, timestamp: Date.now(), id, payload: { iframe, ready: true } }, WIDGET_ORIGIN, null);
}

/** Another frame on the customer's page: an ad, an embed, anything. */
function foreignWindow(): Window {
  const other = document.createElement('iframe');
  document.body.appendChild(other);
  if (!other.contentWindow) throw new Error('foreign iframe has no window');
  return other.contentWindow;
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  sdk = new WeldSDK({ widgetId: 'wgt_test', baseUrl: WIDGET_ORIGIN, logging: { enabled: false } });
  const initialised = sdk.init();
  await vi.waitFor(() => frame('Weld Widget'));
  ready('launcher');
  ready('widget');
  await initialised;
});

afterEach(() => {
  sdk.destroy();
  document.body.innerHTML = '';
  sessionStorage.clear();
  vi.restoreAllMocks();
});

describe('messages from the widget iframes', () => {
  it('opens and closes the widget on messages from its own iframes', () => {
    post({ type: 'launcher:clicked' }, WIDGET_ORIGIN, frame('Weld Launcher').contentWindow);
    expect(sdk.getState().widget.isOpen).toBe(true);

    post({ type: 'weld:close' }, WIDGET_ORIGIN, frame('Weld Widget').contentWindow);
    expect(sdk.getState().widget.isOpen).toBe(false);
  });

  // `launcher:clicked` toggles, so each forged click is checked on its own.
  it.each([
    ['another frame on the page', () => ['https://evil.example', foreignWindow()] as const],
    ['another frame from the widget origin', () => [WIDGET_ORIGIN, foreignWindow()] as const],
    ['its own iframe after navigating to another origin', () => ['https://evil.example', frame('Weld Launcher').contentWindow] as const],
    ['a message without a source window', () => [WIDGET_ORIGIN, null] as const],
    ['its own iframe with an opaque origin', () => ['null', frame('Weld Launcher').contentWindow] as const],
  ])('ignores a launcher click from %s', (_name, sender) => {
    const [origin, source] = sender();
    post({ type: 'launcher:clicked' }, origin, source);

    expect(sdk.getState().widget.isOpen).toBe(false);
  });

  it('ignores its own iframe when it has no parsable src', () => {
    const launcher = frame('Weld Launcher');
    launcher.removeAttribute('src');
    post({ type: 'launcher:clicked' }, WIDGET_ORIGIN, launcher.contentWindow);

    expect(sdk.getState().widget.isOpen).toBe(false);
  });

  it('ignores a forged close', () => {
    sdk.open();
    post({ type: 'weld:close' }, 'https://evil.example', foreignWindow());

    expect(sdk.getState().widget.isOpen).toBe(true);
  });

  it('ignores a forged unread count', () => {
    post({ type: 'weld:unread-count', count: 99 }, 'https://evil.example', foreignWindow());
    expect(sdk.getState().launcher.badge.count).toBe(0);

    post({ type: 'weld:unread-count', count: 3 }, WIDGET_ORIGIN, frame('Weld Widget').contentWindow);
    expect(sdk.getState().launcher.badge.count).toBe(3);
  });

  it('shows no image overlay on the host page', () => {
    post({ type: 'weld:image:open', url: 'javascript:alert(document.domain)' }, WIDGET_ORIGIN, frame('Weld Widget').contentWindow);
    post({ type: 'weld:image:open', url: 'javascript:alert(document.domain)' }, 'https://evil.example', foreignWindow());

    expect(document.getElementById('weld-image-lightbox')).toBeNull();
  });
});
