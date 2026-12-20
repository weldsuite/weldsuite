import { describe, expect, it } from 'vitest';
import { countryFlagLoaders } from './country-flags';

describe('countryFlagLoaders', () => {
  it('loads an SVG flag for every code it lists', async () => {
    const entries = Object.entries(countryFlagLoaders);
    expect(entries.length).toBeGreaterThan(250);
    const loaded = await Promise.all(entries.map(async ([code, load]) => [code, (await load()).default] as const));
    const broken = loaded.filter(([, svg]) => typeof svg !== 'string' || !svg.startsWith('<svg')).map(([code]) => code);
    expect(broken).toEqual([]);
  });

  it('keys the flags by upper-case two-letter code', () => {
    expect(Object.keys(countryFlagLoaders).filter((code) => !/^[A-Z]{2}$/.test(code))).toEqual([]);
    expect(countryFlagLoaders).toHaveProperty('NL');
    expect(countryFlagLoaders).toHaveProperty('EU');
  });
});
