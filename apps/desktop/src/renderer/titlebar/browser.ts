import type { Area, PanelSection, TitlebarBrowser, TitlebarState } from '../../shared/shell-state';

/**
 * The address row over a website, the message when it didn't load, and the
 * line to drag between two pages. The shell draws these itself, outside the
 * website's own view, so no site can imitate or cover the address.
 */
const api = window.weldsuiteTitlebar;
const isMac = api.platform === 'darwin';

const element = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const row = element<HTMLDivElement>('#browser');
const back = element<HTMLButtonElement>('#site-back');
const forward = element<HTMLButtonElement>('#site-forward');
const reload = element<HTMLButtonElement>('#site-reload');
const form = element<HTMLFormElement>('#address-form');
const field = element<HTMLInputElement>('#address');
const shown = element<HTMLElement>('#shown');
const insecure = element<HTMLElement>('#insecure');
const warning = element<HTMLElement>('#warning');
const actions = [...document.querySelectorAll<HTMLButtonElement>('.action')];
const beside = element<HTMLButtonElement>('#beside');
const openInBrowser = element<HTMLButtonElement>('#open-in-browser');
const progress = element<HTMLElement>('#progress');
const note = element<HTMLElement>('#note');
const failure = element<HTMLElement>('#failure');
const divider = element<HTMLElement>('#divider');

/** TOOLBAR_HEIGHT in main/areas.ts; what the toolbar area has more is the note's. */
const ROW_HEIGHT = 40;

let current: TitlebarBrowser | null = null;
/** The width of the two pages together, for the divider. */
let pagesWidth = 0;

function name(button: HTMLElement, label: string, keys = ''): void {
  button.ariaLabel = label;
  button.title = keys ? `${label} (${keys})` : label;
}

function put(target: HTMLElement, area: Area | null): void {
  target.hidden = !area;
  if (!area) return;
  target.style.left = `${area.x}px`;
  target.style.top = `${area.y}px`;
  target.style.width = `${area.width}px`;
  target.style.height = `${area.height}px`;
}

function setText(target: Element, text: string): void {
  if (target.textContent !== text) target.textContent = text;
}

export function drawBrowser({ browser, areas, strings }: TitlebarState): void {
  const switched = browser?.tabId !== current?.tabId;
  current = browser;
  put(row, browser && areas.toolbar && { ...areas.toolbar, height: ROW_HEIGHT });
  put(note, browser?.note && areas.toolbar ? { ...areas.toolbar, y: areas.toolbar.y + ROW_HEIGHT, height: areas.toolbar.height - ROW_HEIGHT } : null);
  put(failure, browser?.failure ? areas.web : null);
  put(divider, areas.divider);
  divider.ariaLabel = strings.divider;
  if (areas.divider && areas.web) {
    pagesWidth = areas.web.x + areas.web.width;
    divider.ariaValueNow = String(Math.round((areas.divider.x / pagesWidth) * 100));
  }
  if (!browser) return;

  row.ariaLabel = strings.browser;
  name(back, strings.back, isMac ? '⌘[' : 'Alt+←');
  name(forward, strings.forward, isMac ? '⌘]' : 'Alt+→');
  name(reload, strings.reload, isMac ? '⌘R' : 'Ctrl+R');
  name(openInBrowser, strings.openInBrowser);
  back.disabled = !browser.canGoBack;
  forward.disabled = !browser.canGoForward;
  progress.hidden = !browser.loading;

  field.ariaLabel = strings.address;
  // Someone typing keeps what they typed, until another tab is on screen.
  if (switched || document.activeElement !== field) {
    field.value = browser.url;
    field.removeAttribute('aria-invalid');
  }
  [browser.before, browser.site, browser.after].forEach((part, index) => setText(shown.children[index]!, part));
  field.title = browser.url;
  insecure.hidden = browser.secure || browser.warning !== null;
  setText(insecure, strings.notSecure);
  warning.hidden = !browser.warning;
  setText(warning.lastElementChild!, browser.warning?.title ?? '');
  warning.title = browser.warning?.detail ?? '';

  for (const button of actions) {
    const section = button.dataset.section as Exclude<PanelSection, 'groups'>;
    button.hidden = !browser.panel;
    button.ariaPressed = String(browser.section === section);
    setText(button.lastElementChild!, strings[section]);
    button.title = strings[section];
  }
  beside.hidden = !browser.beside;
  if (browser.beside) {
    name(beside, browser.beside.label);
    beside.setAttribute('aria-pressed', String(browser.beside.on));
  }

  setText(note, browser.note ?? '');
  note.title = browser.note ?? '';
  setText(failure.children[0]!, browser.failure?.title ?? '');
  setText(failure.children[1]!, browser.failure?.detail ?? '');
  setText(failure.children[2]!, strings.tryAgain);
}

back.addEventListener('click', () => api.back());
forward.addEventListener('click', () => api.forward());
reload.addEventListener('click', () => api.reload());
failure.querySelector('button')!.addEventListener('click', () => api.reload());
beside.addEventListener('click', () => api.beside());
openInBrowser.addEventListener('click', () => api.openInBrowser());
for (const button of actions) {
  button.addEventListener('click', () => api.panel(button.dataset.section as PanelSection));
}

// ------------------------------------------------------------------ address

api.onFocusAddress(() => {
  field.focus();
  field.select();
});
field.addEventListener('focus', () => field.select());
field.addEventListener('input', () => field.removeAttribute('aria-invalid'));
field.addEventListener('blur', () => {
  field.value = current?.url ?? '';
  field.removeAttribute('aria-invalid');
});
field.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') field.blur();
});
form.addEventListener('submit', (event) => {
  event.preventDefault();
  void api.goTo(field.value).then((went) => {
    if (went) field.blur();
    else field.ariaInvalid = 'true';
  });
});

// ------------------------------------------------------------------ divider

let dragging = false;
let queued: number | null = null;

divider.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  dragging = true;
  divider.setPointerCapture(event.pointerId);
});
divider.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  if (queued === null) {
    requestAnimationFrame(() => {
      if (queued !== null) api.divider(queued);
      queued = null;
    });
  }
  queued = event.clientX;
});
for (const end of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
  divider.addEventListener(end, () => {
    dragging = false;
  });
}
divider.addEventListener('dblclick', () => api.divider(pagesWidth / 2));
divider.addEventListener('keydown', (event) => {
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
  if (!step) return;
  event.preventDefault();
  api.divider(divider.offsetLeft + (step * pagesWidth) / 20);
});
