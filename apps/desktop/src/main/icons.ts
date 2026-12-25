export type IconUse = 'window' | 'tray';

/**
 * The file in resources/ for a window's icon (the taskbar shows it) or the
 * tray's. Only macOS recolours a template image to suit its menu bar; anywhere
 * else the template is a black mark that disappears on a dark taskbar, so
 * Windows and Linux get the app icon. The .ico holds every size Windows asks for.
 */
export function iconFile(use: IconUse, platform: NodeJS.Platform): string {
  if (platform === 'win32') return 'icon.ico';
  return platform === 'darwin' && use === 'tray' ? 'trayTemplate.png' : 'icon.png';
}
