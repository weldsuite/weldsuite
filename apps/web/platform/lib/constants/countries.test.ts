import { afterEach, describe, expect, it, vi } from 'vitest';
import { COUNTRIES, countryName, localizedCountries } from './countries';

afterEach(() => vi.unstubAllGlobals());

describe('countryName', () => {
  it('names a country in the language asked for, however the code is written', () => {
    expect(countryName('NL', 'en')).toBe('Netherlands');
    expect(countryName('nl', 'nl')).toBe('Nederland');
    expect(countryName('DE', 'fr')).toBe('Allemagne');
  });

  it('shows what is stored when it is no country code', () => {
    expect(countryName('Nederland', 'en')).toBe('Nederland');
    expect(countryName('', 'en')).toBe('');
  });

  it('shows the code when the browser has no name for it', () => {
    vi.stubGlobal('Intl', { ...Intl, DisplayNames: class { of() { return undefined; } } });
    expect(countryName('nl', 'en')).toBe('nl');
  });
});

describe('localizedCountries', () => {
  it('names every country in the language, sorted for it', () => {
    const dutch = localizedCountries('nl');
    expect(dutch).toHaveLength(COUNTRIES.length);
    expect(dutch.find((country) => country.code === 'DE')?.name).toBe('Duitsland');
    const names = dutch.map((country) => country.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'nl')));
  });

  it('falls back to the English list in a browser without region names', () => {
    vi.stubGlobal('Intl', { ...Intl, DisplayNames: undefined });
    expect(localizedCountries('nl')).toBe(COUNTRIES);
  });
});
