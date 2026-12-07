/**
 * The workspace's brand on its recipient pages: its logo and colour. Both come
 * from the workspace's WeldBound settings, so both are checked before they
 * reach the page: the colour becomes CSS in a nonced <style> (only a #hex gets
 * there), the logo an <img> (only https, or a path on this origin such as
 * /public/bound/a/…).
 */

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/** The colour as `#rrggbb` (lower case), or null when it is not a 3- or 6-digit hex colour. */
export function brandColor(value: string | null | undefined): string | null {
  const color = value?.trim() ?? ''
  if (!HEX.test(color)) return null
  const digits = color.slice(1).toLowerCase()
  return `#${digits.length === 3 ? [...digits].map((d) => d + d).join('') : digits}`
}

function channel(hex: string, at: number): number {
  const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}

/** WCAG relative luminance of a `#rrggbb` colour. */
export function luminance(hex: string): number {
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)
}

/** WCAG contrast ratio of two `#rrggbb` colours. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (light + 0.05) / (dark + 0.05)
}

/** White or black, whichever reads better on the colour. */
export function readableOn(hex: string): '#ffffff' | '#000000' {
  return contrast(hex, '#ffffff') >= contrast(hex, '#000000') ? '#ffffff' : '#000000'
}

/**
 * The CSS that puts the brand on the buttons and switches, or null without a
 * usable colour. Only a validated hex colour is interpolated.
 */
export function brandCss(value: string | null | undefined): string | null {
  const color = brandColor(value)
  if (!color) return null
  return `:root{--brand:${color};--primary:${color};--primary-foreground:${readableOn(color)}}`
}

/** A logo address the page may load, or null. */
export function logoSrc(value: string | null | undefined): string | null {
  const src = value?.trim() ?? ''
  if (!src) return null
  if (src.startsWith('/')) return src.startsWith('//') || src.includes('\\') ? null : src
  try {
    return new URL(src).protocol === 'https:' ? src : null
  } catch {
    return null
  }
}
