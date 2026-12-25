import type { TitlebarTheme } from '../shared/shell-state';

/**
 * The title bar's colours. The page reports its real ones once it loads
 * (`weldsuite:page-theme`, preload/index.ts); these are the platform's
 * `--shell-chrome`, `--background` and `--border`
 * (apps/web/platform/app/globals.css) and only cover the moment before that,
 * picked from the OS appearance.
 */
export const CHROME_THEMES: Record<'light' | 'dark', TitlebarTheme> = {
  light: { chrome: '#f3f3f3', background: '#ffffff', dark: false, border: '#e5e5e5' },
  dark: { chrome: '#282828', background: '#1c1d1f', dark: true, border: '#2e3238' },
};

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

function readHex(value: unknown): string | null {
  return typeof value === 'string' && HEX_COLOR.test(value) ? value.toLowerCase() : null;
}

/** 4% of the text colour over the background: the rail's colour, for a page that doesn't name it. */
function tint(background: string, dark: boolean): string {
  const target = dark ? 255 : 0;
  const channels = [1, 3, 5].map((at) => {
    const value = Number.parseInt(background.slice(at, at + 2), 16);
    return Math.round(value + (target - value) * 0.04).toString(16).padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

/** What a page reported, checked; null when it names no usable background. */
export function readPageTheme(payload: unknown): TitlebarTheme | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const value = payload as Record<string, unknown>;
  const background = readHex(value.background);
  if (!background) return null;
  const dark = value.dark === true;
  return { background, dark, border: readHex(value.border), chrome: readHex(value.chrome) ?? tint(background, dark) };
}

export function sameTheme(a: TitlebarTheme, b: TitlebarTheme): boolean {
  return a.background === b.background && a.dark === b.dark && a.border === b.border && a.chrome === b.chrome;
}
