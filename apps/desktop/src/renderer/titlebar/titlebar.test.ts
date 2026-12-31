// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TitlebarApi } from '../../preload/titlebar';
import type { TitlebarState, TitlebarTab } from '../../shared/shell-state';

const PINNED = 1;
const LOOSE = 2;

const tab = (id: number, pinned: boolean): TitlebarTab => ({
  id,
  title: `Tab ${id}`,
  icon: null,
  badge: false,
  pinned,
  web: false,
  beside: false,
  group: null,
});

const state = {
  tabs: [tab(PINNED, true), tab(LOOSE, false)],
  groups: [],
  activeId: LOOSE,
  theme: { chrome: '#f3f3f3', background: '#ffffff', dark: false, border: null },
  railWidth: 0,
  nav: null,
  browser: null,
  areas: { toolbar: null, web: null, divider: null },
  focused: true,
  fullScreen: false,
  strings: {},
} as unknown as TitlebarState;

const close = vi.fn<(id: number) => void>();
const activate = vi.fn<(id: number) => void>();
const tabMenu = vi.fn<TitlebarApi['tabMenu']>();

const element = (id: number) => document.querySelector<HTMLElement>(`.tab[data-id="${id}"]`)!;

/** Every way the strip itself has to close a tab. */
const WAYS: Readonly<Record<string, (target: HTMLElement) => void>> = {
  'the close button': (target) => target.querySelector<HTMLElement>('.close')!.click(),
  'the middle button': (target) => target.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true })),
  'the Delete key': (target) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true })),
};

beforeAll(async () => {
  const page = new DOMParser().parseFromString(readFileSync(path.join(__dirname, 'index.html'), 'utf8'), 'text/html');
  document.body.replaceChildren(...page.body.children);
  vi.stubGlobal('ResizeObserver', class { observe() {} });
  Element.prototype.scrollIntoView = () => {};
  Element.prototype.setPointerCapture = () => {};
  window.weldsuiteTitlebar = {
    platform: 'darwin',
    getState: async () => null,
    onState: (listener: (next: TitlebarState) => void) => listener(state),
    onFocusAddress: () => {},
    onMenuOpen: () => {},
    close,
    activate,
    tabMenu,
  } as unknown as TitlebarApi;
  await import('./titlebar');
});

beforeEach(() => vi.clearAllMocks());

describe('closing a tab from the strip', () => {
  it.each(Object.keys(WAYS))('%s closes a tab', (way) => {
    WAYS[way]!(element(LOOSE));
    expect(close).toHaveBeenCalledExactlyOnceWith(LOOSE);
  });

  it.each(Object.keys(WAYS))('%s leaves a pinned tab alone', (way) => {
    WAYS[way]!(element(PINNED));
    expect(close).not.toHaveBeenCalled();
  });
});

describe("a tab's menu", () => {
  const press = (init: MouseEventInit) => element(PINNED).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, ...init }));
  const askForMenu = (init: MouseEventInit) =>
    element(PINNED).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 20, ...init }));

  it.each<[string, MouseEventInit]>([
    ['the right button', { button: 2 }],
    ['Ctrl and a click on macOS', { button: 0, ctrlKey: true }],
  ])('%s opens it and stays on the open tab', (_way, init) => {
    press(init);
    askForMenu(init);
    expect(tabMenu).toHaveBeenCalledExactlyOnceWith(PINNED, 90, 20, 0);
    expect(activate).not.toHaveBeenCalled();
  });

  it('opens under the tab from the keyboard', () => {
    askForMenu({ button: 0 });
    expect(tabMenu).toHaveBeenCalledExactlyOnceWith(PINNED, 0, 0, 1);
  });

  it('is not in the way of a plain click', () => {
    press({ button: 0 });
    expect(activate).toHaveBeenCalledExactlyOnceWith(PINNED);
  });
});
