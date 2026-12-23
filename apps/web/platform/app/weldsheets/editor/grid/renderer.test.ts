import { describe, expect, it } from 'vitest';
import { dropdownArrowCenter, horizontalAlign, outerSides, textBaseline, wrapLines, wrappedBox } from './renderer';
import { defaultTextClass, defaultTextColor, ownTextColor, wantsDarkText } from './theme';

describe('text on a fill in dark mode', () => {
  it('is dark where that reads better than white', () => {
    expect(wantsDarkText('#ffff00')).toBe(true);
    // The green the colour scale and the first preset fill with.
    expect(wantsDarkText('#57bb8a')).toBe(true);
    expect(wantsDarkText('#1a73e8')).toBe(false);
    expect(wantsDarkText('#202124')).toBe(false);
    expect(wantsDarkText(undefined)).toBe(false);
  });
});

describe('text without a colour of its own', () => {
  const light = { dark: false, text: '#111111' };
  const dark = { dark: true, text: '#eeeeee' };

  it('turns light on a dark fill in light mode, and dark on a light one in dark mode', () => {
    expect(defaultTextColor('#000000', light)).toBe('#ffffff');
    expect(defaultTextColor('#ffff00', light)).toBe('#111111');
    expect(defaultTextColor('#ffff00', dark)).toBe('#202124');
    expect(defaultTextColor('#000000', dark)).toBe('#eeeeee');
    expect(defaultTextClass('#000000')).toBe('text-white');
  });

  it('is the theme\'s without a fill', () => {
    expect(defaultTextColor(undefined, light)).toBe('#111111');
    expect(defaultTextColor(undefined, dark)).toBe('#eeeeee');
    expect(defaultTextClass(undefined)).toBe('');
  });
});

describe('a text colour of its own', () => {
  it('follows the theme when it is black, and is lightened when it is too dark to read in dark mode', () => {
    expect(ownTextColor('#000000', undefined, true)).toBeUndefined();
    expect(ownTextColor('#434343', undefined, true)).not.toBe('#434343');
    expect(ownTextColor('#ff9900', undefined, true)).toBe('#ff9900');
  });

  it('stays as picked in light mode and on a fill', () => {
    expect(ownTextColor('#000000', undefined, false)).toBe('#000000');
    expect(ownTextColor('#000000', '#ffff00', true)).toBe('#000000');
  });
});

describe('where text goes without an alignment', () => {
  it('puts numbers on the right, and keeps an alignment that is set', () => {
    expect(horizontalAlign(undefined, 5)).toBe('right');
    expect(horizontalAlign(undefined, 'five')).toBe('left');
    expect(horizontalAlign({ hAlign: 'center' }, 5)).toBe('center');
  });
});

describe('borders of a merged cell', () => {
  it('are only on its outline', () => {
    const merge = { r1: 1, c1: 1, r2: 2, c2: 3 };
    expect(outerSides(merge, 1, 1)).toEqual({ top: true, right: false, bottom: false, left: true });
    expect(outerSides(merge, 2, 3)).toEqual({ top: false, right: true, bottom: true, left: false });
    expect(outerSides(undefined, 0, 0)).toEqual({ top: true, right: true, bottom: true, left: true });
  });
});

describe('wrapped text in its cell', () => {
  // Every character 10 pixels wide.
  const ctx = { measureText: (t: string) => ({ width: t.length * 10 }) };

  it('breaks at spaces, and inside a word that is wider than the cell', () => {
    expect(wrapLines(ctx, 'one two three', 70)).toEqual(['one two', 'three']);
    expect(wrapLines(ctx, 'see https://weldsuite.eu/x', 80)).toEqual(['see', 'https://', 'weldsuit', 'e.eu/x']);
    expect(wrapLines(ctx, 'a\n\nb', 50)).toEqual(['a', '', 'b']);
  });

  it('never splits an emoji, and always moves on in a cell narrower than a character', () => {
    expect(wrapLines(ctx, '😀😀', 10)).toEqual(['😀', '😀']);
    expect(wrapLines(ctx, 'abc', 5)).toEqual(['a', 'b', 'c']);
  });

  it('starts where the grid draws it, whatever the alignment, and never above the padding', () => {
    const px = 40 / 3;
    expect(wrappedBox(100, 2, undefined).top).toBeCloseTo(100 - 2 * px * 1.25 - 4);
    expect(wrappedBox(100, 2, { vAlign: 'middle' }).top).toBeCloseTo((100 - 2 * px * 1.25) / 2);
    expect(wrappedBox(100, 2, { vAlign: 'top' }).top).toBe(4);
    expect(wrappedBox(21, 3, undefined).top).toBe(4);
  });
});

describe('the arrow of a drop-down list', () => {
  it('sits beside the text, wherever that is in a tall cell', () => {
    const cell = { x: 0, y: 0, w: 100, h: 80 };
    const y = (style?: { vAlign: 'top' | 'middle' | 'bottom' }) => dropdownArrowCenter(cell, style)[1];
    expect(y()).toBeGreaterThan(60);
    expect(y()).toBeLessThan(textBaseline(cell, undefined));
    expect(y({ vAlign: 'middle' })).toBeCloseTo(40);
    expect(y({ vAlign: 'top' })).toBeLessThan(20);
  });
});
