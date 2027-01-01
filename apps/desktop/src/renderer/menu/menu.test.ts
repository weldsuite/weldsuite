// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MenuApi } from '../../preload/menu';
import type { MenuRequest } from '../../shared/menu';

const choose = vi.fn<(id: number) => void>();
const close = vi.fn<() => void>();
let show: (request: MenuRequest) => void;

const request: MenuRequest = {
  name: 'Inbox',
  entries: [
    { id: 0, label: 'New tab', icon: 'new-tab', keys: '⌘T', enabled: true },
    { id: 1, label: 'Move', icon: 'window', enabled: false },
    null,
    { id: 2, label: 'Add to group', icon: 'add-to-group', enabled: true, items: [{ id: 3, label: '<b>Acme</b>', color: 'blue', enabled: true }] },
    { id: 4, label: 'Close tab', icon: 'close', enabled: true },
  ],
  at: { x: 40, y: 20 },
  keyboard: false,
  theme: { chrome: '#282828', background: '#1c1d1f', dark: true, border: '#333333' },
};

const menus = () => [...document.querySelectorAll<HTMLElement>('[role="menu"]')];
const item = (id: number) => document.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
const press = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

beforeAll(async () => {
  window.weldsuiteMenu = { onShow: (listener) => (show = listener), onHide: () => {}, choose, close } as MenuApi;
  await import('./menu');
});

beforeEach(() => {
  vi.clearAllMocks();
  show(request);
});

describe('the menu', () => {
  it('shows what it was sent, as text, in the colours of the page', () => {
    expect(menus()).toHaveLength(1);
    expect(menus()[0]!.ariaLabel).toBe('Inbox');
    expect([...document.querySelectorAll('.label')].map((label) => label.textContent)).toEqual(['New tab', 'Move', 'Add to group', 'Close tab']);
    expect(document.documentElement.dataset.theme).toBe('dark');
    item(2).click();
    expect(item(3).querySelector('.label')!.textContent).toBe('<b>Acme</b>');
  });

  it('chooses an item on a click, never one that is off', () => {
    item(1).click();
    expect(choose).not.toHaveBeenCalled();
    item(4).click();
    expect(choose).toHaveBeenCalledExactlyOnceWith(4);
  });

  it('closes on a press next to it, not on one in it', () => {
    item(0).dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(close).not.toHaveBeenCalled();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('is worked with the keyboard, past what is off and around the ends', () => {
    press('ArrowDown');
    expect(document.activeElement).toBe(item(0));
    press('ArrowDown');
    expect(document.activeElement).toBe(item(2));
    press('End');
    press('ArrowDown');
    expect(document.activeElement).toBe(item(0));
    press('c');
    expect(document.activeElement).toBe(item(4));
    press('Escape');
    expect(close).toHaveBeenCalledOnce();
  });

  it('goes into a submenu and back out one level at a time', () => {
    item(2).focus();
    press('ArrowRight');
    expect(document.activeElement).toBe(item(3));
    expect(item(2).ariaExpanded).toBe('true');
    press('Escape');
    expect(menus()).toHaveLength(1);
    expect(document.activeElement).toBe(item(2));
    expect(close).not.toHaveBeenCalled();
  });

  it('starts at the first item when a key opened it', () => {
    show({ ...request, keyboard: true });
    expect(menus()).toHaveLength(1);
    expect(document.activeElement).toBe(item(0));
  });
});
