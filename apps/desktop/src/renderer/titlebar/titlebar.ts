import './titlebar.css';
import type { TitlebarApi } from '../../preload/titlebar';
import type { TitlebarGroup, TitlebarState, TitlebarTab } from '../../shared/shell-state';
import { drawBrowser } from './browser';

/**
 * The title bar: the tabs, for a page without its own the back, forward and
 * reload buttons, and the address row over a website (browser.ts). Main holds the state (main/shell-window.ts) and sends
 * all of it on every change; this draws it and reports what's clicked.
 */
declare global {
  interface Window {
    weldsuiteTitlebar: TitlebarApi;
  }
}

const api = window.weldsuiteTitlebar;
const isMac = api.platform === 'darwin';

/** A tab narrower than this no longer shows its label usefully: offer the list. */
const NARROW_TAB = 100;
/** Narrower than this not even a word fits next to the icon: the icon stands alone. */
const TINY_TAB = 78;
/** How far a press moves before it's a drag. */
const DRAG_START = 5;
/** How far below the title bar a dropped tab leaves the window. */
const DETACH_DISTANCE = 48;

const element = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const bar = element<HTMLDivElement>('.titlebar');
const strip = element<HTMLDivElement>('#tabs');
const nav = element<HTMLDivElement>('#nav');
const home = element<HTMLButtonElement>('#home');
const back = element<HTMLButtonElement>('#back');
const forward = element<HTMLButtonElement>('#forward');
const reload = element<HTMLButtonElement>('#reload');
const newTab = element<HTMLButtonElement>('#new-tab');
const allTabs = element<HTMLButtonElement>('#all-tabs');

const logo = home.querySelector('svg')!;
const CLOSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>';

const GLOBE_ICON =
  '<svg class="globe" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c3 3 3.5 6 3.5 9s-.5 6-3.5 9c-3-3-3.5-6-3.5-9s.5-6 3.5-9" /></svg>';

let state: TitlebarState | null = null;
let shownActive: number | null = null;

bar.dataset.platform = api.platform;

// ------------------------------------------------------------------ drawing

function name(button: HTMLElement, label: string, keys = ''): void {
  button.ariaLabel = label;
  button.title = keys ? `${label} (${keys})` : label;
}

function createTab(id: number): HTMLDivElement {
  const tab = document.createElement('div');
  tab.className = 'tab';
  tab.role = 'tab';
  tab.dataset.id = String(id);
  const icon = document.createElement('span');
  icon.className = 'icon';
  const label = document.createElement('span');
  label.className = 'label';
  // For the mouse: a tab can't contain a button for assistive tech, so the
  // Delete key and the context menu close it there.
  const close = document.createElement('span');
  close.className = 'close';
  close.ariaHidden = 'true';
  close.innerHTML = CLOSE_ICON;
  const group = document.createElement('span');
  group.className = 'group';
  group.hidden = true;
  tab.append(group, icon, label, close);
  return tab;
}

function drawIcon(holder: Element, src: string | null, web: boolean): void {
  const current = holder.firstElementChild;
  if (src) {
    if (current instanceof HTMLImageElement) {
      if (current.src !== src) current.src = src;
      return;
    }
    const image = new Image();
    image.alt = '';
    image.src = src;
    holder.replaceChildren(image);
  } else if (!(current instanceof SVGElement) || current.classList.contains('globe') !== web) {
    if (web) holder.innerHTML = GLOBE_ICON;
    else holder.replaceChildren(logo.cloneNode(true));
  }
}

/** `first`: the first tab of its group next to the ones before it, which says the group's name. */
function drawTab(tab: HTMLElement, info: TitlebarTab, current: TitlebarState, group: TitlebarGroup | undefined, first: boolean): void {
  const active = info.id === current.activeId;
  tab.ariaSelected = String(active);
  tab.tabIndex = active ? 0 : -1;
  tab.classList.toggle('pinned', info.pinned);
  tab.classList.toggle('unread', info.badge);
  tab.classList.toggle('beside', info.beside);
  tab.ariaLabel = [info.title, info.badge && current.strings.unread, group?.name].filter(Boolean).join(', ');
  if (group) tab.dataset.group = group.color;
  else delete tab.dataset.group;
  const groupName = tab.querySelector<HTMLElement>('.group')!;
  groupName.hidden = !group || !first || info.pinned;
  groupName.textContent = group?.name ?? '';
  tab.title = info.title;
  tab.querySelector('.label')!.textContent = info.title;
  tab.querySelector<HTMLElement>('.close')!.title = current.strings.closeTab;
  drawIcon(tab.querySelector('.icon')!, info.icon, info.web);
}

/** The elements stay with their tabs, so focus and a drag survive an update. */
function drawTabs(current: TitlebarState): void {
  const existing = new Map([...strip.children].map((child) => [(child as HTMLElement).dataset.id, child as HTMLElement]));
  const groups = new Map(current.groups.map((group) => [group.id, group]));
  const wanted = current.tabs.map((info, index) => {
    const tab = existing.get(String(info.id)) ?? createTab(info.id);
    existing.delete(String(info.id));
    const first = info.group !== current.tabs[index - 1]?.group;
    drawTab(tab, info, current, groups.get(info.group ?? ''), first);
    return tab;
  });
  for (const gone of existing.values()) gone.remove();
  wanted.forEach((tab, index) => {
    if (strip.children[index] !== tab) strip.insertBefore(tab, strip.children[index] ?? null);
  });
}

function measure(): void {
  const wide = [...strip.querySelectorAll<HTMLElement>('.tab:not(.pinned)')];
  let narrow = strip.scrollWidth > strip.clientWidth + 1;
  for (const tab of wide) {
    const width = tab.offsetWidth;
    const small = width < NARROW_TAB;
    tab.classList.toggle('narrow', small);
    tab.classList.toggle('tiny', width < TINY_TAB);
    narrow ||= small && wide.length > 1;
  }
  allTabs.hidden = !narrow;
}

function draw(next: TitlebarState): void {
  state = next;
  const root = document.documentElement;
  const { theme, strings } = next;
  root.dataset.theme = theme.dark ? 'dark' : 'light';
  root.style.setProperty('--chrome', theme.chrome);
  root.style.setProperty('--page', theme.background);
  if (theme.border) root.style.setProperty('--line', theme.border);
  else root.style.removeProperty('--line');
  root.style.setProperty('--rail-width', `${next.railWidth}px`);
  bar.dataset.rail = String(next.railWidth > 0);
  bar.dataset.focused = String(next.focused);
  bar.dataset.fullScreen = String(next.fullScreen);

  const mod = isMac ? '⌘' : 'Ctrl+';
  strip.ariaLabel = strings.tabs;
  name(home, strings.home);
  name(newTab, strings.newTab, `${mod}T`);
  name(allTabs, strings.allTabs);
  name(back, strings.back, isMac ? '⌘[' : 'Alt+←');
  name(forward, strings.forward, isMac ? '⌘]' : 'Alt+→');
  name(reload, strings.reload, `${mod}R`);

  nav.hidden = !next.nav;
  back.disabled = !next.nav?.canGoBack;
  forward.disabled = !next.nav?.canGoForward;

  drawTabs(next);
  drawBrowser(next);
  measure();
  if (shownActive !== next.activeId) {
    shownActive = next.activeId;
    strip.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

api.onState(draw);
void api.getState().then((first) => {
  if (first && !state) draw(first);
});
new ResizeObserver(measure).observe(bar);

// ------------------------------------------------------------------ buttons

home.addEventListener('click', () => api.home());
back.addEventListener('click', () => api.back());
forward.addEventListener('click', () => api.forward());
reload.addEventListener('click', () => api.reload());
newTab.addEventListener('click', () => api.newTab());
allTabs.addEventListener('click', (event) => {
  const { left, bottom } = allTabs.getBoundingClientRect();
  api.tabList(left, bottom + 4, event.detail === 0 ? 1 : 0);
});
// The menu lies over the whole window: a press on the empty strip is for closing it, not for moving the window.
api.onMenuOpen((open) => {
  document.documentElement.classList.toggle('menu-open', open);
  if (!open) strip.querySelector('.has-menu')?.classList.remove('has-menu');
});

// --------------------------------------------------------------------- tabs

function tabAt(target: EventTarget | null): HTMLElement | null {
  return target instanceof Element ? target.closest<HTMLElement>('.tab') : null;
}

const idOf = (tab: HTMLElement) => Number(tab.dataset.id);

/** No stray click or key closes a pinned tab (nor does Ctrl+W, main/index.ts); its menu can. */
function closeTab(tab: HTMLElement): void {
  if (!tab.classList.contains('pinned')) api.close(idOf(tab));
}

strip.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  const tab = tabAt(event.target);
  if (!tab) return;
  strip.querySelector('.has-menu')?.classList.remove('has-menu');
  tab.classList.add('has-menu');
  // A key opens it under the tab, a pointer where it is.
  const { left, bottom } = tab.getBoundingClientRect();
  if (event.button === 2 || event.ctrlKey) api.tabMenu(idOf(tab), event.clientX, event.clientY, 0);
  else api.tabMenu(idOf(tab), left, bottom, 1);
});

// Middle click closes; its press would start autoscroll.
strip.addEventListener('mousedown', (event) => {
  if (event.button === 1) event.preventDefault();
});
strip.addEventListener('auxclick', (event) => {
  const tab = tabAt(event.target);
  if (event.button === 1 && tab) closeTab(tab);
});

strip.addEventListener('click', (event) => {
  const tab = tabAt(event.target);
  if (tab && event.target instanceof Element && event.target.closest('.close')) closeTab(tab);
});

strip.addEventListener(
  'wheel',
  (event) => {
    if (event.deltaX === 0) strip.scrollLeft += event.deltaY;
  },
  { passive: true },
);

/** The place a tab takes when it lands before `sibling` (null: at the end), in the list without it. */
function indexBefore(tab: HTMLElement, sibling: Element | null): number {
  const others = [...strip.children].filter((child) => child !== tab);
  return sibling ? others.indexOf(sibling) : others.length;
}

const ARROW_STEP: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 };

strip.addEventListener('keydown', (event) => {
  const tab = tabAt(event.target);
  if (!tab) return;
  const tabs = [...strip.children] as HTMLElement[];
  const at = tabs.indexOf(tab);
  const step = ARROW_STEP[event.key] ?? 0;
  if (step && event.ctrlKey && event.shiftKey) {
    // Keyboard's own way to reorder.
    if (tabs[at + step]) api.move(idOf(tab), at + step);
  } else if (step) {
    tabs[(at + step + tabs.length) % tabs.length]!.focus();
  } else if (event.key === 'Home') {
    tabs[0]!.focus();
  } else if (event.key === 'End') {
    tabs.at(-1)!.focus();
  } else if (event.key === 'Enter' || event.key === ' ') {
    api.activate(idOf(tab));
  } else if (event.key === 'Delete') {
    closeTab(tab);
  } else {
    return;
  }
  event.preventDefault();
});

// ---------------------------------------------------------------- dragging

interface Drag {
  tab: HTMLElement;
  pointerId: number;
  startX: number;
  startY: number;
  scroll: number;
  moving: boolean;
  /** The tab it lands before; null for the end. */
  before: Element | null;
  detach: boolean;
}

let drag: Drag | null = null;

function clearMarkers(): void {
  for (const tab of strip.querySelectorAll('.drop-before, .drop-after')) tab.classList.remove('drop-before', 'drop-after');
}

/** Pinned tabs stay among themselves, and so do the others. */
function siblings(tab: HTMLElement): HTMLElement[] {
  const pinned = tab.classList.contains('pinned');
  return ([...strip.children] as HTMLElement[]).filter((child) => child.classList.contains('pinned') === pinned);
}

function dragTo(current: Drag, x: number, y: number): void {
  const { tab } = current;
  tab.style.translate = `${x - current.startX + strip.scrollLeft - current.scroll}px 0`;
  current.detach = y > bar.offsetHeight + DETACH_DISTANCE || y < -DETACH_DISTANCE;
  clearMarkers();
  const group = siblings(tab);
  const others = group.filter((other) => other !== tab);
  const at = x - strip.getBoundingClientRect().left + strip.scrollLeft;
  const next = others.find((other) => at < other.offsetLeft + other.offsetWidth / 2);
  current.before = next ?? group.at(-1)!.nextElementSibling;
  if (current.before === tab) current.before = tab.nextElementSibling;
  // Where it already is: nothing to mark.
  if (current.detach || current.before === tab.nextElementSibling) return;
  if (next) next.classList.add('drop-before');
  else others.at(-1)?.classList.add('drop-after');
}

function endDrag(drop: boolean): void {
  const current = drag;
  if (!current) return;
  drag = null;
  const { tab } = current;
  clearMarkers();
  tab.classList.remove('lifted');
  tab.style.translate = '';
  document.documentElement.classList.remove('dragging');
  if (tab.hasPointerCapture(current.pointerId)) tab.releasePointerCapture(current.pointerId);
  if (!drop || !current.moving) return;
  if (current.detach) api.detach(idOf(tab));
  else if (current.before !== tab.nextElementSibling) api.move(idOf(tab), indexBefore(tab, current.before));
}

strip.addEventListener('pointerdown', (event) => {
  const tab = tabAt(event.target);
  if (!tab || drag || event.button !== 0 || (event.target instanceof Element && event.target.closest('.close'))) return;
  // macOS: Ctrl with a click is the right button. It only asks for the menu.
  if (event.ctrlKey && api.platform === 'darwin') return;
  // On the press, like a browser: the page is there by the time the button is up.
  if (tab.ariaSelected !== 'true') api.activate(idOf(tab));
  drag = {
    tab,
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    scroll: strip.scrollLeft,
    moving: false,
    before: tab.nextElementSibling,
    detach: false,
  };
  tab.setPointerCapture(event.pointerId);
});

strip.addEventListener('pointermove', (event) => {
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.moving) {
    if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_START) return;
    drag.moving = true;
    drag.tab.classList.add('lifted');
    document.documentElement.classList.add('dragging');
  }
  dragTo(drag, event.clientX, event.clientY);
});

strip.addEventListener('pointerup', (event) => {
  if (event.pointerId === drag?.pointerId) endDrag(true);
});
strip.addEventListener('pointercancel', () => endDrag(false));
strip.addEventListener('lostpointercapture', () => endDrag(false));
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') endDrag(false);
});
