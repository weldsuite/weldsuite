import { describe, expect, it, vi } from 'vitest';
import { keyLabel, menuEntries } from './shell-menu';

describe('keyLabel', () => {
  it('writes the keys as the system does', () => {
    expect(keyLabel('CmdOrCtrl+T', true)).toBe('⌘T');
    expect(keyLabel('CmdOrCtrl+Shift+T', true)).toBe('⇧⌘T');
    expect(keyLabel('CmdOrCtrl+Shift+T', false)).toBe('Ctrl+Shift+T');
  });
});

describe('menuEntries', () => {
  const pin = vi.fn();
  const move = vi.fn();
  const join = vi.fn();
  const { entries, run } = menuEntries(
    [
      { label: 'Pin', icon: 'pin', click: pin },
      null,
      { label: 'Move', click: move, enabled: false },
      { label: 'Add to group', submenu: [{ label: 'Acme', color: 'blue', click: join }] },
    ],
    true,
  );

  it('sends the page numbers instead of what the items do', () => {
    expect(structuredClone(entries)).toMatchObject([
      { id: 0, label: 'Pin', icon: 'pin', enabled: true },
      null,
      { id: 1, label: 'Move', enabled: false },
      { id: 2, label: 'Add to group', items: [{ id: 3, label: 'Acme', color: 'blue', enabled: true }] },
    ]);
  });

  it('runs what was chosen, in a submenu too, and nothing that is off or unknown', () => {
    for (const id of [0, 3, 1, 2, 99, -1]) run(id);
    expect(pin).toHaveBeenCalledOnce();
    expect(join).toHaveBeenCalledOnce();
    expect(move).not.toHaveBeenCalled();
  });
});
