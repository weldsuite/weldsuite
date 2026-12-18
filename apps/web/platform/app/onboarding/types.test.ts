/**
 * Where the setup's country picker starts: the server's answer for the
 * connection when the picker lists it, else the browser's guess from its
 * languages.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectUserCountry, startingCountry } from './types';

function languages(...tags: string[]) {
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(tags);
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(tags[0] ?? '');
}

describe('startingCountry', () => {
  it("takes the server's country when the picker lists it", () => {
    expect(startingCountry('BE', 'US')).toBe('BE');
  });

  it("keeps the browser's guess otherwise", () => {
    expect(startingCountry(null, 'US')).toBe('US');
    expect(startingCountry(undefined, 'US')).toBe('US');
    expect(startingCountry('ZZ', 'US')).toBe('US');
  });
});

describe('detectUserCountry', () => {
  afterEach(() => vi.restoreAllMocks());

  it('reads the region, not the language that looks like a country', () => {
    languages('nl-BE', 'en');
    expect(detectUserCountry()).toBe('BE');
    languages('de-AT');
    expect(detectUserCountry()).toBe('AT');
    languages('zh-Hant-TW');
    expect(detectUserCountry()).toBe('TW');
  });

  it('infers a region from a language without one', () => {
    languages('nl');
    expect(detectUserCountry()).toBe('NL');
  });

  it('falls back when nothing names a country', () => {
    languages();
    expect(detectUserCountry('GB')).toBe('GB');
  });
});
