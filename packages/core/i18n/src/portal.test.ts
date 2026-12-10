import { describe, expect, it } from 'vitest';
import { portalDictionaries, requestLocale } from './portal';

const en = { hello: 'Hello' };
const nl = { hello: 'Hallo' };
const de = { hello: 'Guten Tag' };

describe('portalDictionaries', () => {
  const files = {
    '../locales/de.json': () => Promise.resolve(de),
    '../locales/notes.json': () => Promise.resolve({ hello: 'not a language' }),
  };
  const dictionaries = portalDictionaries({ en, nl }, files);

  it('has the hand-kept languages and the files named by a language code', () => {
    expect(dictionaries.has('en')).toBe(true);
    expect(dictionaries.has('nl')).toBe(true);
    expect(dictionaries.has('de')).toBe(true);
    expect(dictionaries.has('pl')).toBe(false);
  });

  it('gives a hand-kept module as it is and reads a file when it is asked for', async () => {
    expect(await dictionaries.get('nl')).toBe(nl);
    expect(await dictionaries.get('de')).toBe(de);
  });

  it('gives English for a language it has no dictionary for', async () => {
    expect(await dictionaries.get('pl')).toBe(en);
  });
});

describe('requestLocale', () => {
  const has = (locale: string) => ['en', 'nl', 'de', 'no'].includes(locale);

  it("takes the page's own language first", () => {
    expect(requestLocale(has, { preferred: 'de-AT', cookieHeader: 'locale=nl', acceptLanguage: 'nl' })).toBe('de');
  });

  it('then the locale cookie, among other cookies', () => {
    expect(requestLocale(has, { cookieHeader: 'theme=dark; locale=nl-BE', acceptLanguage: 'de' })).toBe('nl');
  });

  it('then the first Accept-Language entry it has a dictionary for', () => {
    expect(requestLocale(has, { acceptLanguage: 'pl-PL,nb-NO;q=0.8,en;q=0.5' })).toBe('no');
  });

  it('skips what it has no dictionary for, and falls back to English', () => {
    expect(requestLocale(has, { preferred: 'pl', cookieHeader: 'locale=fr', acceptLanguage: 'ja' })).toBe('en');
    expect(requestLocale(has, {})).toBe('en');
  });

  it('ignores a cookie it cannot decode', () => {
    expect(requestLocale(has, { cookieHeader: 'locale=%E0%A4%A', acceptLanguage: 'de' })).toBe('de');
  });
});
