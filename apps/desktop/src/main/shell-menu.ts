import type { MenuEntries, MenuEntry } from '../shared/menu';

/**
 * A menu in WeldSuite's own look, as main writes it: what each item does goes
 * with it. The page that draws it (renderer/menu) gets numbers instead. No
 * Electron in here, so it's tested on its own (shell-menu.test.ts).
 */
export interface ShellMenuItem extends Pick<MenuEntry, 'label' | 'icon' | 'image' | 'color' | 'checked'> {
  click?(): void;
  /** An Electron accelerator, shown only; the keys themselves are handled in shortcuts.ts. */
  keys?: string;
  enabled?: boolean;
  submenu?: ShellMenu;
}

/** Null is a line between two parts. */
export type ShellMenu = Array<ShellMenuItem | null>;

/** `CmdOrCtrl+Shift+T` → `⇧⌘T` on macOS, `Ctrl+Shift+T` elsewhere. */
export function keyLabel(accelerator: string, isMac: boolean): string {
  const keys = accelerator.split('+');
  if (!isMac) return keys.map((key) => (key === 'CmdOrCtrl' ? 'Ctrl' : key)).join('+');
  const letter = keys.at(-1)!;
  return `${keys.includes('Alt') ? '⌥' : ''}${keys.includes('Shift') ? '⇧' : ''}${keys.includes('CmdOrCtrl') ? '⌘' : ''}${letter}`;
}

/** The menu as its page gets it, and what to run for the number that comes back. */
export function menuEntries(menu: ShellMenu, isMac: boolean): { entries: MenuEntries; run: (id: number) => void } {
  const items: ShellMenuItem[] = [];
  const read = (part: ShellMenu): MenuEntries =>
    part.map((item) => {
      if (!item) return null;
      const { label, icon, image, color, checked, keys, submenu, enabled = true } = item;
      const id = items.push(item) - 1;
      return { id, label, icon, image, color, checked, enabled, keys: keys && keyLabel(keys, isMac), items: submenu && read(submenu) };
    });
  return {
    entries: read(menu),
    run: (id) => {
      const item = items[id];
      if (item && item.enabled !== false) item.click?.();
    },
  };
}
