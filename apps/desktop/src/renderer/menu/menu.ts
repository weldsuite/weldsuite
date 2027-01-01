import type { MenuApi } from '../../preload/menu';
import type { MenuEntries, MenuEntry, MenuRequest } from '../../shared/menu';
import { iconMarkup } from './icons';

declare global {
  interface Window {
    weldsuiteMenu: MenuApi;
  }
}

/** Kept clear of the window's edges. */
const EDGE = 8;
/** How long the pointer rests on another item before a submenu opens or closes: a crossing doesn't count. */
const REST_MS = 120;

const api = window.weldsuiteMenu;
const root = document.documentElement;

/** The menu and the submenus open in it, outermost first. */
let levels: HTMLElement[] = [];
let resting: ReturnType<typeof setTimeout> | undefined;

const itemsOf = (menu: Element) => [...menu.querySelectorAll<HTMLElement>('.item:not([aria-disabled="true"])')];
const itemAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('.item') : null);
const submenus = new WeakMap<HTMLElement, { name: string; entries: MenuEntries }>();

function createItem(entry: MenuEntry): HTMLElement {
  const item = document.createElement('button');
  item.type = 'button';
  item.className = 'item';
  item.tabIndex = -1;
  item.role = entry.checked === undefined ? 'menuitem' : 'menuitemradio';
  if (entry.checked !== undefined) item.ariaChecked = String(entry.checked);
  if (!entry.enabled) item.ariaDisabled = 'true';
  item.dataset.id = String(entry.id);

  if (entry.icon) {
    item.insertAdjacentHTML('beforeend', iconMarkup(entry.icon));
  } else if (entry.image) {
    const image = new Image();
    image.alt = '';
    image.src = entry.image;
    item.append(image);
  } else if (entry.color || entry.checked !== undefined) {
    const mark = document.createElement('span');
    mark.className = entry.color ? 'dot' : 'blank';
    if (entry.color) mark.dataset.group = entry.color;
    item.append(mark);
  }

  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = entry.label;
  item.append(label);

  if (entry.keys) {
    const keys = document.createElement('span');
    keys.className = 'keys';
    keys.ariaHidden = 'true';
    keys.textContent = entry.keys;
    item.append(keys);
  }
  if (entry.checked) item.insertAdjacentHTML('beforeend', iconMarkup('check'));
  if (entry.items) {
    item.ariaHasPopup = 'menu';
    item.ariaExpanded = 'false';
    item.insertAdjacentHTML('beforeend', iconMarkup('more'));
    submenus.set(item, { name: entry.label, entries: entry.items });
  }
  return item;
}

function createMenu(name: string, entries: MenuEntries): HTMLElement {
  const menu = document.createElement('div');
  menu.className = 'menu';
  menu.role = 'menu';
  menu.ariaLabel = name;
  menu.tabIndex = -1;
  for (const entry of entries) {
    if (entry) {
      menu.append(createItem(entry));
    } else {
      const line = document.createElement('div');
      line.className = 'line';
      line.role = 'separator';
      menu.append(line);
    }
  }
  return menu;
}

/** Right of `x`, or left of `otherX` where there's no room; moved up as far as it needs. */
function place(menu: HTMLElement, x: number, y: number, otherX = x): void {
  const { offsetWidth: width, offsetHeight: height } = menu;
  const fits = x + width <= innerWidth - EDGE;
  menu.style.left = `${Math.max(EDGE, fits ? x : otherX - width)}px`;
  menu.style.top = `${Math.max(EDGE, Math.min(y, innerHeight - EDGE - height))}px`;
  menu.style.transformOrigin = fits ? 'top left' : 'top right';
}

/** Close the submenus deeper than this one. */
function closeBelow(menu: HTMLElement): void {
  for (const deeper of levels.splice(levels.indexOf(menu) + 1)) deeper.remove();
  for (const item of menu.querySelectorAll<HTMLElement>('[aria-expanded="true"]')) item.ariaExpanded = 'false';
}

function openSubmenu(item: HTMLElement, enter: boolean): void {
  const menu = item.closest<HTMLElement>('.menu')!;
  const wanted = submenus.get(item);
  if (!wanted) return;
  if (item.ariaExpanded !== 'true') {
    closeBelow(menu);
    const submenu = createMenu(wanted.name, wanted.entries);
    document.body.append(submenu);
    levels.push(submenu);
    item.ariaExpanded = 'true';
    const box = item.getBoundingClientRect();
    // Its first item level with this one: 4px of padding and the border.
    place(submenu, box.right, box.top - 5, box.left);
  }
  if (enter) itemsOf(levels.at(-1)!)[0]?.focus();
}

function clear(): void {
  clearTimeout(resting);
  for (const menu of levels) menu.remove();
  levels = [];
}

api.onHide(clear);
api.onShow(({ name, entries, at, keyboard, theme }: MenuRequest) => {
  clear();
  root.dataset.theme = theme.dark ? 'dark' : 'light';
  if (theme.border) root.style.setProperty('--line', theme.border);
  else root.style.removeProperty('--line');
  const menu = createMenu(name, entries);
  document.body.append(menu);
  levels = [menu];
  place(menu, at.x, at.y);
  (keyboard ? (itemsOf(menu)[0] ?? menu) : menu).focus();
});

// ------------------------------------------------------------------ pointer

document.addEventListener('contextmenu', (event) => event.preventDefault());

document.addEventListener('pointerdown', (event) => {
  if (!(event.target instanceof Element && event.target.closest('.menu'))) api.close();
});

document.addEventListener('click', (event) => {
  const item = itemAt(event.target);
  if (!item || item.ariaDisabled === 'true') return;
  // `detail` is 0 for Enter and the space bar.
  if (submenus.has(item)) openSubmenu(item, event.detail === 0);
  else api.choose(Number(item.dataset.id));
});

document.addEventListener('pointermove', (event) => {
  const menu = event.target instanceof Element ? event.target.closest<HTMLElement>('.menu') : null;
  if (!menu) return;
  const item = itemAt(event.target);
  const next = item && item.ariaDisabled !== 'true' ? item : menu;
  if (next === document.activeElement) return;
  next.focus({ preventScroll: true });
  clearTimeout(resting);
  resting = setTimeout(() => {
    if (submenus.has(next)) openSubmenu(next, false);
    else closeBelow(menu);
  }, REST_MS);
});

document.documentElement.addEventListener('pointerleave', () => levels.at(-1)?.focus({ preventScroll: true }));

// ----------------------------------------------------------------- keyboard

document.addEventListener('keydown', (event) => {
  const focused = document.activeElement;
  const menu = focused?.closest<HTMLElement>('.menu') ?? levels.at(-1);
  if (!menu) return;
  const items = itemsOf(menu);
  const at = items.indexOf(focused as HTMLElement);
  const depth = levels.indexOf(menu);
  const goTo = (index: number) => {
    clearTimeout(resting);
    closeBelow(menu);
    items.at(index % items.length)?.focus();
  };

  if (event.key === 'ArrowDown') goTo(at + 1);
  else if (event.key === 'ArrowUp') goTo(at < 0 ? -1 : at - 1);
  else if (event.key === 'Home') goTo(0);
  else if (event.key === 'End') goTo(-1);
  else if (event.key === 'ArrowRight' && at >= 0) openSubmenu(items[at]!, true);
  else if ((event.key === 'ArrowLeft' || event.key === 'Escape') && depth > 0) {
    const parent = levels[depth - 1]!;
    const opener = parent.querySelector<HTMLElement>('[aria-expanded="true"]');
    closeBelow(parent);
    opener?.focus();
  } else if (event.key === 'Escape' || event.key === 'Tab') api.close();
  else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
    // A letter goes to the next item that starts with it.
    const letter = event.key.toLocaleLowerCase();
    const order = [...items.slice(at + 1), ...items.slice(0, at + 1)];
    order.find((item) => item.querySelector('.label')?.textContent?.toLocaleLowerCase().startsWith(letter))?.focus();
  } else return;
  event.preventDefault();
});
