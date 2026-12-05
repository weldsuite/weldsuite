/**
 * Theme colours to RGB. A colour names an RGB value or a theme slot, and
 * `bg1`/`tx1`/`bg2`/`tx2` go through the colour map of the master (or the
 * layout's override) first, as in PowerPoint. The changes then apply in
 * order: luminance multiply and offset (in HSL), tint, shade, alpha.
 */

import type { Color, ColorAlias, ColorScheme, SchemeSlot } from '../model/types';
import { DEFAULT_COLORS } from '../model/defaults';

export type ColorMap = Record<ColorAlias, SchemeSlot>;

export const DEFAULT_COLOR_MAP: ColorMap = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };

export interface ColorContext {
  colors: ColorScheme;
  map: ColorMap;
}

export const DEFAULT_COLOR_CONTEXT: ColorContext = { colors: DEFAULT_COLORS, map: DEFAULT_COLOR_MAP };

export interface ResolvedColor {
  /** `#rrggbb`. */
  hex: string;
  /** 0–1. */
  alpha: number;
}

const ALIASES: ReadonlySet<string> = new Set(['bg1', 'tx1', 'bg2', 'tx2']);

function parseHex(hex: string | undefined): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return [0, 0, 0];
  const n = Number.parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function toHex([r, g, b]: [number, number, number]): string {
  const c = (v: number) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

function rgbToHsl([r, g, b]: [number, number, number]): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb([h, s, l]: [number, number, number]): [number, number, number] {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [hue(h + 1 / 3) * 255, hue(h) * 255, hue(h - 1 / 3) * 255];
}

/** The RGB value and alpha of `color` under a theme and colour map. */
export function resolveColor(color: Color | undefined, ctx: ColorContext = DEFAULT_COLOR_CONTEXT): ResolvedColor {
  if (!color) return { hex: '#000000', alpha: 1 };
  let rgb: [number, number, number];
  if (color.rgb) rgb = parseHex(color.rgb);
  else if (color.scheme) {
    const slot = ALIASES.has(color.scheme) ? ctx.map[color.scheme as ColorAlias] : (color.scheme as SchemeSlot);
    rgb = parseHex(ctx.colors[slot]);
  } else rgb = [0, 0, 0];
  if (color.lumMod !== undefined || color.lumOff !== undefined) {
    const [h, s, l] = rgbToHsl(rgb);
    rgb = hslToRgb([h, s, Math.min(1, Math.max(0, l * (color.lumMod ?? 1) + (color.lumOff ?? 0)))]);
  }
  if (color.tint !== undefined) rgb = rgb.map((c) => 255 - (255 - c) * color.tint!) as [number, number, number];
  if (color.shade !== undefined) rgb = rgb.map((c) => c * color.shade!) as [number, number, number];
  return { hex: toHex(rgb), alpha: color.alpha ?? 1 };
}

/** `#rrggbb`, or `rgba(…)` when not opaque. */
export function cssColor(color: Color | undefined, ctx: ColorContext = DEFAULT_COLOR_CONTEXT): string {
  const { hex, alpha } = resolveColor(color, ctx);
  return alpha >= 1 ? hex : rgba(hex, alpha);
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = parseHex(hex);
  return `rgba(${r},${g},${b},${Math.round(alpha * 1000) / 1000})`;
}

/** Relative luminance (WCAG) of `#rrggbb`, 0–1. */
export function luminance(hex: string): number {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = parseHex(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio of two `#rrggbb` colours, 1–21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
