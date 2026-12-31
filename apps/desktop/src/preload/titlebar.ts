import { contextBridge, ipcRenderer } from 'electron';
import { PANEL_SECTIONS, type PanelSection, type TitlebarState } from '../shared/shell-state';

const send = (channel: string, ...args: number[]) => ipcRenderer.send(`weldsuite:titlebar:${channel}`, ...args);

const api = {
  platform: process.platform,
  getState: (): Promise<TitlebarState | null> => ipcRenderer.invoke('weldsuite:titlebar:state'),
  onState: (listener: (state: TitlebarState) => void) => {
    ipcRenderer.on('weldsuite:titlebar-state', (_event, state: TitlebarState) => listener(state));
  },
  activate: (id: number) => send('activate', id),
  close: (id: number) => send('close', id),
  newTab: () => send('new-tab'),
  /** `index`: the place in the list without this tab. */
  move: (id: number, index: number) => send('move', id, index),
  detach: (id: number) => send('detach', id),
  /** `x`, `y`: where in the window. `keyboard`: 1 when it was opened with a key. */
  tabMenu: (id: number, x: number, y: number, keyboard: 0 | 1) => send('tab-menu', id, Math.round(x), Math.round(y), keyboard),
  tabList: (x: number, y: number, keyboard: 0 | 1) => send('tab-list', Math.round(x), Math.round(y), keyboard),
  onMenuOpen: (listener: (open: boolean) => void) => {
    ipcRenderer.on('weldsuite:titlebar:menu-open', (_event, open: boolean) => listener(open));
  },
  back: () => send('back'),
  forward: () => send('forward'),
  reload: () => send('reload'),
  home: () => send('home'),
  // The address row over a website.
  goTo: (address: string): Promise<boolean> => ipcRenderer.invoke('weldsuite:titlebar:go-to', address),
  onFocusAddress: (listener: () => void) => {
    ipcRenderer.on('weldsuite:titlebar:focus-address', () => listener());
  },
  openInBrowser: () => send('open-in-browser'),
  beside: () => send('beside'),
  divider: (x: number) => send('divider', Math.round(x)),
  panel: (section: PanelSection) => send('panel', PANEL_SECTIONS.indexOf(section)),
};

export type TitlebarApi = typeof api;

contextBridge.exposeInMainWorld('weldsuiteTitlebar', api);
