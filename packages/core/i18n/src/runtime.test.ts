import { describe, expect, it } from 'vitest';
import { createHeaderAdapter } from './adapters/header';
import { loadNamespace } from './lazy';
import {
  languages,
  localeConfig,
  loadLocale,
  memoryLanguages,
  pickerLanguages,
  resolveLanguage,
  stableLanguages,
} from './locales';
import { plural } from './plural';

describe('languages', () => {
  it('registers forty languages, each with a name, an English name and an Intl tag', () => {
    expect(languages).toHaveLength(40);
    for (const code of languages) {
      const { name, englishName, intlLocale } = localeConfig[code];
      expect(name).not.toBe('');
      expect(englishName).not.toBe('');
      expect(() => new Intl.DateTimeFormat(intlLocale)).not.toThrow();
    }
  });

  it('offers the finished ones, English first and the rest by English name', () => {
    expect(pickerLanguages[0]).toBe('en');
    expect(new Set(pickerLanguages)).toEqual(new Set(stableLanguages));
    const rest = pickerLanguages.slice(1).map((code) => localeConfig[code].englishName);
    expect(rest).toEqual([...rest].sort((a, b) => a.localeCompare(b, 'en')));
    for (const code of pickerLanguages) expect(localeConfig[code].experimental).toBe(false);
  });
});

describe('resolveLanguage', () => {
  it('maps tags from outside to the language that decides', () => {
    expect(resolveLanguage('nb-NO')).toBe('no');
    expect(resolveLanguage('nn')).toBe('no');
    expect(resolveLanguage('sh')).toBe('sr');
    expect(resolveLanguage('mo')).toBe('ro');
    expect(resolveLanguage('de-AT')).toBe('de');
    expect(resolveLanguage(' PT_br ')).toBe('pt');
    expect(resolveLanguage('zh-CN')).toBeUndefined();
    expect(resolveLanguage('')).toBeUndefined();
    expect(resolveLanguage('-')).toBeUndefined();
    expect(resolveLanguage(null)).toBeUndefined();
  });

  it('lists the languages a translation memory fills, the hand-kept ones only where partial', () => {
    expect(memoryLanguages).toHaveLength(36);
    expect(memoryLanguages).toEqual(expect.arrayContaining(['de', 'pl', 'pt', 'sr', 'se']));
    // pt has modules for WeldBooks Brasil and its memory fills the rest; nl, es and fr are complete by hand.
    for (const handKept of ['en', 'nl', 'es', 'fr']) expect(memoryLanguages).not.toContain(handKept);
  });

  it('skips an experimental language when asked for the offered ones only', () => {
    // Every language is offered now: mark Polish experimental for the length of this test.
    const polish = localeConfig.pl as { experimental: boolean };
    polish.experimental = true;
    try {
      expect(resolveLanguage('pl-PL')).toBe('pl');
      expect(resolveLanguage('pl-PL', { stableOnly: true })).toBeUndefined();
    } finally {
      polish.experimental = false;
    }
    expect(resolveLanguage('pl-PL', { stableOnly: true })).toBe('pl');
    expect(resolveLanguage('de-AT', { stableOnly: true })).toBe('de');
  });
});

describe('the header adapter', () => {
  const read = (input: Parameters<typeof createHeaderAdapter>[0]) => createHeaderAdapter(input).read?.();

  it('reads the cookie first, then the first Accept-Language tag the app offers', () => {
    expect(read({ cookie: 'a=1; locale=fr', acceptLanguage: 'de' })).toBe('fr');
    expect(read({ cookie: 'locale=xx', acceptLanguage: 'it;q=0.9' })).toBe('it');
    expect(read({ acceptLanguage: 'zh-CN, pl;q=0.9, sv-SE;q=0.8' })).toBe('pl');
    expect(read({ acceptLanguage: 'zh-CN' })).toBeUndefined();
    // A language that is still experimental is passed over for the next one.
    const polish = localeConfig.pl as { experimental: boolean };
    polish.experimental = true;
    try {
      expect(read({ acceptLanguage: 'zh-CN, pl;q=0.9, sv-SE;q=0.8' })).toBe('sv');
    } finally {
      polish.experimental = false;
    }
    expect(read({})).toBeUndefined();
    expect(() => createHeaderAdapter({}).write('de')).not.toThrow();
  });
});

describe('plural', () => {
  it('follows the language the plural rules of its Intl tag', () => {
    const forms = { one: '{count} file', few: '{count} files (few)', many: '{count} files (many)', other: '{count} files' };
    expect(plural(1, forms, 'en')).toBe('1 file');
    expect(plural(3, forms, 'pl')).toBe('3 files (few)');
    expect(plural(5, forms, 'ru')).toBe('5 files (many)');
    // A form the call site does not supply falls back to `other`.
    expect(plural(5, { one: '{count} file', other: '{count} files' }, 'pl')).toBe('5 files');
    // Latin has no ICU data of its own: it is counted like Italian.
    expect(plural(1, forms, 'la')).toBe('1 file');
  });
});

describe('loadNamespace', () => {
  it('loads a hand-kept namespace from its module and a memory language from the loaded bundle', async () => {
    const english = await loadNamespace('en', 'common');
    const german = await loadNamespace('de', 'common');
    const bundle = await loadLocale('de');
    expect(german).toBe((bundle as unknown as Record<string, unknown>).common);
    expect(Object.keys(german)).toEqual(Object.keys(english));
    expect(await loadNamespace('de', 'common')).toBe(german);
  });
});
