import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { nl } from '@weldsuite/i18n/locales/nl';
import { nlBE } from '@weldsuite/i18n/locales/nl-BE';
import { es } from '@weldsuite/i18n/locales/es';
import { fr } from '@weldsuite/i18n/locales/fr';
import { pt } from '@weldsuite/i18n/locales/pt';

type Shape = 'string' | 'list' | 'tree' | 'other';

function shapeOf(value: unknown): Shape {
  if (typeof value === 'string') return 'string';
  if (Array.isArray(value)) return 'list';
  if (value !== null && typeof value === 'object') return 'tree';
  return 'other';
}

/** Every leaf path of a locale tree with what sits there. */
function leaves(tree: unknown, prefix = '', out = new Map<string, Shape>()): Map<string, Shape> {
  if (shapeOf(tree) !== 'tree') return out;
  for (const [key, value] of Object.entries(tree as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (shapeOf(value) === 'tree') leaves(value, path, out);
    else out.set(path, shapeOf(value));
  }
  return out;
}

/** Paths where `locale` holds a string and English a tree (or the reverse), as `path: locale≠en`. */
function shapeMismatches(locale: unknown): string[] {
  const english = leaves(en);
  const englishTrees = new Set<string>();
  for (const path of english.keys()) {
    const parts = path.split('.');
    for (let i = 1; i < parts.length; i++) englishTrees.add(parts.slice(0, i).join('.'));
  }
  const out: string[] = [];
  for (const [path, shape] of leaves(locale)) {
    const theirs = english.get(path);
    if (theirs && theirs !== shape) out.push(`${path}: ${shape}≠${theirs}`);
    // A string where English has an object, e.g. a leftover sentence where English now has
    // `{ one, other }` plural forms: the merged bundle keeps the string and `plural()` breaks.
    else if (!theirs && englishTrees.has(path)) out.push(`${path}: ${shape}≠tree`);
  }
  return out;
}

describe('locale shape', () => {
  // The languages offered in the pickers: each needs every key English has.
  it.each([
    ['nl', nl],
    ['es', es],
    ['fr', fr],
  ] as const)('gives %s every key English has', (_locale, bundle) => {
    const theirs = leaves(bundle);
    const missing = [...leaves(en).keys()].filter((path) => !theirs.has(path));
    expect(missing).toEqual([]);
  });

  it.each([
    ['nl', nl],
    ['es', es],
    ['fr', fr],
    ['pt', pt],
  ] as const)('keeps %s in the same shape as English where both have a key', (_locale, bundle) => {
    expect(shapeMismatches(bundle)).toEqual([]);
  });

  it('keeps Belgian Dutch to texts Dutch has, worded differently, with the same placeholders', () => {
    const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(([name]) => name).sort((a, b) => a.localeCompare(b));
    const at = (tree: unknown, path: string) => path.split('.').reduce((node, key) => (node as Record<string, unknown> | undefined)?.[key], tree);
    const wrong = [...leaves(nlBE).keys()].filter((path) => {
      const own = at(nlBE, path);
      const dutch = at(nl, path);
      return typeof own !== 'string' || typeof dutch !== 'string' || own === dutch || placeholders(own).join() !== placeholders(dutch).join();
    });
    expect(wrong).toEqual([]);
  });
});
