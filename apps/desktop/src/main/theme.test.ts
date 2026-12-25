import { describe, expect, it } from 'vitest';
import { readPageTheme, sameTheme } from './theme';

describe('readPageTheme', () => {
  it('takes the page’s own colours', () => {
    expect(readPageTheme({ background: '#FFFFFF', dark: false, border: '#E5E5E5', chrome: '#F3F3F3' })).toEqual({
      background: '#ffffff',
      dark: false,
      border: '#e5e5e5',
      chrome: '#f3f3f3',
    });
  });

  it('tints the background when a page names no rail colour', () => {
    expect(readPageTheme({ background: '#ffffff' })).toMatchObject({ chrome: '#f5f5f5', border: null, dark: false });
    expect(readPageTheme({ background: '#000000', dark: true })?.chrome).toBe('#0a0a0a');
  });

  it('refuses anything that isn’t a colour', () => {
    expect(readPageTheme(null)).toBeNull();
    expect(readPageTheme({ background: 'red' })).toBeNull();
    expect(readPageTheme({ background: '#ffffff', border: 'url(x)' })?.border).toBeNull();
  });

  it('compares every colour', () => {
    const theme = readPageTheme({ background: '#ffffff' })!;
    expect(sameTheme(theme, { ...theme })).toBe(true);
    expect(sameTheme(theme, { ...theme, chrome: '#000000' })).toBe(false);
  });
});
