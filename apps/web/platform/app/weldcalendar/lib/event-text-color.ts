/** Text on a light event colour (gray-900). */
const DARK = '#111827';
const LIGHT = '#ffffff';
/** White is kept on every colour it can be read on; yellow, orange and light green take dark text. */
const MIN_WHITE_CONTRAST = 3;

/** WCAG relative luminance of a `#rgb` / `#rrggbb` colour; null for anything else. */
function luminance(color: string): number | null {
  const short = /^#([\da-f])([\da-f])([\da-f])$/i.exec(color);
  const hex = short ? short.slice(1).map((digit) => digit + digit).join('') : /^#([\da-f]{6})/i.exec(color)?.[1];
  if (!hex) return null;
  const [r, g, b] = [0, 2, 4].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The text colour that can be read on an event drawn in `background`. */
export function eventTextColor(background: string): string {
  const level = luminance(background.trim());
  if (level === null) return LIGHT;
  return 1.05 / (level + 0.05) >= MIN_WHITE_CONTRAST ? LIGHT : DARK;
}
