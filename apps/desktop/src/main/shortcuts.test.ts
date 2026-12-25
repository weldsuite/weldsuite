import { describe, expect, it } from 'vitest';
import { pageCommand, reservedCommand, type KeyPress } from '../shared/shortcuts';

/** "ctrl+shift+T" → a key press. */
function press(combo: string): KeyPress {
  const parts = combo.split('+');
  const key = parts.pop()!;
  const has = (name: string) => parts.includes(name);
  return { key, ctrl: has('ctrl'), shift: has('shift'), alt: has('alt'), meta: has('meta') };
}

describe('reservedCommand', () => {
  it.each([
    ['ctrl+t', 'new-tab'],
    ['ctrl+shift+T', 'reopen-tab'],
    ['ctrl+n', 'new-window'],
    ['ctrl+w', 'close-tab'],
    ['ctrl+F4', 'close-tab'],
    ['ctrl+shift+W', 'close-window'],
    ['ctrl+Tab', 'next-tab'],
    ['ctrl+shift+Tab', 'previous-tab'],
    ['ctrl+3', 'tab-3'],
    ['ctrl+9', 'last-tab'],
    ['F11', 'full-screen'],
  ])('%s is %s on Windows and Linux', (combo, command) => {
    expect(reservedCommand(press(combo), false)).toBe(command);
  });

  it.each(['t', 'ctrl+k', 'ctrl+alt+t', 'ctrl+0', 'ctrl+shift+N', 'meta+t', 'alt+F4'])('%s stays with the page', (combo) => {
    expect(reservedCommand(press(combo), false)).toBeNull();
  });

  it('leaves everything but the numbers to the menu bar on macOS', () => {
    expect(reservedCommand(press('meta+1'), true)).toBe('tab-1');
    expect(reservedCommand(press('meta+t'), true)).toBeNull();
    expect(reservedCommand(press('ctrl+1'), true)).toBeNull();
  });
});

describe('pageCommand', () => {
  it.each([
    ['ctrl+r', 'reload'],
    ['F5', 'reload'],
    ['ctrl+F5', 'hard-reload'],
    ['ctrl+shift+R', 'hard-reload'],
    ['ctrl+=', 'zoom-in'],
    ['ctrl+shift+_', 'zoom-out'],
    ['ctrl+0', 'zoom-reset'],
    ['alt+ArrowLeft', 'back'],
    ['alt+ArrowRight', 'forward'],
  ])('%s is %s', (combo, command) => {
    expect(pageCommand(press(combo), false)).toBe(command);
  });

  it('does nothing for typing, or on macOS', () => {
    expect(pageCommand(press('r'), false)).toBeNull();
    expect(pageCommand(press('ctrl+alt+r'), false)).toBeNull();
    expect(pageCommand(press('ctrl+r'), true)).toBeNull();
  });
});
