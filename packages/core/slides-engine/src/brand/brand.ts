/**
 * Brand kits: a workspace's colours and fonts (Settings → Workspace → Brand
 * kit), put onto a deck. Each colour the kit sets replaces that slot of every
 * theme's colour scheme, and its heading and body fonts replace every theme's
 * font scheme. Text and shapes refer to theme slots and theme fonts, so the
 * whole deck follows, as when a PowerPoint theme changes.
 *
 * The shape is the API contract's `BrandKit` (only the parts a deck uses), so
 * the engine needs no dependency on the contract.
 */

import { SCHEME_SLOTS, type ColorScheme, type FontScheme, type SchemeSlot } from '../model/types';
import type { Presentation } from '../model/presentation';
import { batch, type Op } from '../ops/types';

export interface BrandKitLike {
  /** Theme slots to RGB (`RRGGBB`); slots it leaves out keep the theme's colour. */
  colors: Partial<Record<SchemeSlot, string>>;
  fonts: { heading: string; body: string };
}

const RGB = /^[0-9A-Fa-f]{6}$/;
/** Longest font name a theme takes (model/schema.ts). */
const MAX_FONT = 128;

function fontName(value: string, fallback: string): string {
  const name = value.trim().slice(0, MAX_FONT);
  return name || fallback;
}

/** The colour scheme `colors` makes of `scheme`: well-formed slots replaced, upper case. */
export function brandColors(scheme: ColorScheme, colors: BrandKitLike['colors']): ColorScheme {
  const out = { ...scheme };
  for (const slot of SCHEME_SLOTS) {
    const value = colors[slot];
    if (typeof value === 'string' && RGB.test(value)) out[slot] = value.toUpperCase();
  }
  return out;
}

/** The font scheme the kit's fonts make of `fonts`. */
export function brandFonts(fonts: FontScheme, kit: BrandKitLike['fonts']): FontScheme {
  return { heading: fontName(kit.heading, fonts.heading), body: fontName(kit.body, fonts.body) };
}

/**
 * The op that puts the brand kit on every theme of the deck: one `set` of
 * `colors` and `fonts` per theme that changes (none when the deck already
 * matches the kit).
 */
export function applyBrandKit(p: Presentation, kit: BrandKitLike): Op {
  const ops: Op[] = [];
  for (const theme of p.themes()) {
    const colors = brandColors(theme.colors, kit.colors);
    const fonts = brandFonts(theme.fonts, kit.fonts);
    const patch: Record<string, unknown> = {};
    if (SCHEME_SLOTS.some((s) => colors[s] !== theme.colors[s])) patch.colors = colors;
    if (fonts.heading !== theme.fonts.heading || fonts.body !== theme.fonts.body) patch.fonts = fonts;
    if (Object.keys(patch).length) ops.push({ type: 'set', id: theme.id, patch });
  }
  return batch(ops);
}
