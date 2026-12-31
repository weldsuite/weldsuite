import { webContents, WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import type { MenuRequest } from '../shared/menu';
import type { TitlebarTheme } from '../shared/shell-state';
import { menuEntries, type ShellMenu } from './shell-menu';

export interface MenuLayerHost {
  preload: string;
  url: string;
  theme(): TitlebarTheme;
  /** The shell's own keys work while a menu is open; they close it first. */
  watchKeys(contents: WebContents): void;
  /** A menu opened or closed. */
  toggled(open: boolean): void;
}

/**
 * A window's menus in WeldSuite's own look: a see-through page over the whole
 * window (renderer/menu), because the title bar's page can't draw over the web
 * views under it. It takes every click while it's there, so one next to the
 * menu closes it, as with a menu of the system.
 */
export class MenuLayer {
  private view: WebContentsView | null = null;
  private loaded: Promise<void> | null = null;
  private run: ((id: number) => void) | null = null;
  /** Counts what was asked for: a menu that is still loading when it's no longer wanted stays away. */
  private turn = 0;
  private cameFrom: WebContents | null = null;

  constructor(
    private readonly window: BrowserWindow,
    private readonly host: MenuLayerHost,
  ) {}

  get open(): boolean {
    return this.run !== null;
  }

  owns(contents: WebContents): boolean {
    return this.view?.webContents === contents;
  }

  /** Load the page ahead of the first menu, so that one is as quick as the next. */
  prepare(): Promise<void> {
    if (this.loaded) return this.loaded;
    const view = new WebContentsView({
      webPreferences: { preload: this.host.preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    view.setBackgroundColor('#00000000');
    view.setVisible(false);
    const contents = view.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event) => event.preventDefault());
    contents.on('render-process-gone', () => this.drop());
    contents.on('before-input-event', (_event, input) => {
      const isModifier = ['Meta', 'Control', 'Shift', 'Alt'].includes(input.key);
      if (input.type === 'keyDown' && (input.meta || input.control || input.alt) && !isModifier) this.hide();
    });
    this.host.watchKeys(contents);
    this.view = view;
    this.loaded = contents.loadURL(this.host.url).catch((error: unknown) => {
      console.error('[weldsuite-desktop] failed to load the menu:', error);
      this.drop();
    });
    return this.loaded;
  }

  async show(menu: ShellMenu, request: Pick<MenuRequest, 'name' | 'at' | 'keyboard'>): Promise<void> {
    this.hide();
    const turn = ++this.turn;
    await this.prepare();
    const { view } = this;
    if (turn !== this.turn || !view || this.window.isDestroyed()) return;

    const { entries, run } = menuEntries(menu, process.platform === 'darwin');
    this.run = run;
    const focused = webContents.getFocusedWebContents();
    this.cameFrom = focused === view.webContents ? null : focused;
    const { width, height } = this.window.getContentBounds();
    // Added again: on top of every page that came after it.
    this.window.contentView.addChildView(view);
    view.setBounds({ x: 0, y: 0, width, height });
    view.setVisible(true);
    view.webContents.send('weldsuite:menu:show', { ...request, entries, theme: this.host.theme() } satisfies MenuRequest);
    // On macOS a right-click leaves the window in the background, where a click would only bring it to the front.
    if (!this.window.isFocused()) this.window.focus();
    this.focus();
    this.host.toggled(true);
  }

  focus(): void {
    this.view?.webContents.focus();
  }

  choose(id: number): void {
    const { run } = this;
    this.hide();
    run?.(id);
  }

  hide(): void {
    this.turn++;
    if (!this.run) return;
    this.run = null;
    const { view, cameFrom } = this;
    this.cameFrom = null;
    if (this.window.isDestroyed()) return;
    view?.webContents.send('weldsuite:menu:hide');
    view?.setVisible(false);
    if (this.window.isFocused() && cameFrom && !cameFrom.isDestroyed()) cameFrom.focus();
    this.host.toggled(false);
  }

  /** The window is gone, or the page crashed; the next menu starts with a new one. */
  drop(): void {
    const { view } = this;
    this.hide();
    this.view = null;
    this.loaded = null;
    if (!view) return;
    if (!this.window.isDestroyed()) this.window.contentView.removeChildView(view);
    // Undefined once the view is destroyed, whatever its type says.
    (view.webContents as WebContents | undefined)?.close();
  }
}
