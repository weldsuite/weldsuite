import { contextBridge, ipcRenderer } from 'electron';
import type { TitlebarState } from '../shared/shell-state';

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
  tabMenu: (id: number) => send('tab-menu', id),
  tabList: (x: number, y: number) => send('tab-list', Math.round(x), Math.round(y)),
  back: () => send('back'),
  forward: () => send('forward'),
  reload: () => send('reload'),
  home: () => send('home'),
};

export type TitlebarApi = typeof api;

contextBridge.exposeInMainWorld('weldsuiteTitlebar', api);
