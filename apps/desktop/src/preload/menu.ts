import { contextBridge, ipcRenderer } from 'electron';
import type { MenuRequest } from '../shared/menu';

// The bridge of the page that draws the shell's menus (src/renderer/menu).
// Main answers these from that page only.
const api = {
  onShow: (listener: (request: MenuRequest) => void) => {
    ipcRenderer.on('weldsuite:menu:show', (_event, request: MenuRequest) => listener(request));
  },
  onHide: (listener: () => void) => {
    ipcRenderer.on('weldsuite:menu:hide', () => listener());
  },
  choose: (id: number) => ipcRenderer.send('weldsuite:menu:choose', id),
  close: () => ipcRenderer.send('weldsuite:menu:close'),
};

export type MenuApi = typeof api;

contextBridge.exposeInMainWorld('weldsuiteMenu', api);
