import type { CSSProperties } from 'react'

/**
 * The CSS variables of a booking page's accent colour: the colour itself and
 * a black or white to write on it (by the WCAG relative luminance). Anything
 * that is not a hex colour gives none, and the page keeps the theme's own.
 */
export function accentVars(color: string | null | undefined): CSSProperties | undefined {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color?.trim() ?? '')
  if (!match) return undefined
  const digits = match[1] ?? ''
  const full = digits.length === 3 ? [...digits].map((c) => c + c).join('') : digits
  const channel = (offset: number) => {
    const value = Number.parseInt(full.slice(offset, offset + 2), 16) / 255
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4)
  return {
    '--accent-color': `#${full}`,
    '--accent-contrast': luminance > 0.4 ? '#111111' : '#ffffff',
  } as CSSProperties
}
