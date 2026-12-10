import { describe, expect, it } from 'vitest';
import {
  applyCatalog,
  catalogToModule,
  catalogToText,
  collectUnits,
  hashText,
  isPluralForms,
  parseCatalog,
  pluralCategoriesFor,
  pluralKey,
} from '@weldsuite/i18n/translation-memory';
import { languages, loadLocale, localeConfig, pickerLanguages, resolveLanguage } from '@weldsuite/i18n/locales';
import { en } from '@weldsuite/i18n/locales/en';

describe('hashText', () => {
  it('is stable and tells strings apart', () => {
    expect(hashText('Save')).toBe(hashText('Save'));
    expect(hashText('Save')).not.toBe(hashText('Save '));
    expect(hashText('')).not.toBe(hashText(' '));
  });
});

describe('catalog text', () => {
  const tricky = new Map([
    ['a', 'plain'],
    ['b', 'two\nlines'],
    ['c', 'back\\slash and \\n literal'],
    ['d', 'tick ` and ${price} and {count}'],
    ['e', ' leading and trailing '],
  ]);

  it('round-trips values with newlines, backslashes and template-literal characters', () => {
    expect(parseCatalog(catalogToText(tricky))).toEqual(tricky);
  });

  it('writes a module whose template literal evaluates back to the same catalog', () => {
    const source = catalogToModule(tricky, '// header');
    const body = source.slice(source.indexOf('`') + 1, source.lastIndexOf('`'));
    // What the JavaScript engine makes of the template literal.
    const cooked = new Function(`return \`${body}\`;`)() as string;
    expect(parseCatalog(cooked)).toEqual(tricky);
  });

  it('is deterministic whatever order entries were added in', () => {
    const a = new Map([['b', '2'], ['a', '1']]);
    const b = new Map([['a', '1'], ['b', '2']]);
    expect(catalogToText(a)).toBe(catalogToText(b));
  });
});

describe('applyCatalog', () => {
  const english = {
    title: 'Invoices',
    nested: { save: 'Save', untouched: 'Not translated', list: ['One', 'Two'] },
    count: { one: '{count} invoice', other: '{count} invoices' },
  };
  const pluralId = pluralKey(english.count);
  const catalog = new Map([
    [hashText('Invoices'), 'Faktury'],
    [hashText('Save'), 'Zapisz'],
    [hashText('Two'), 'Dwa'],
    [`${pluralId}.one`, '{count} faktura'],
    [`${pluralId}.few`, '{count} faktury'],
    [`${pluralId}.many`, '{count} faktur'],
    [`${pluralId}.other`, '{count} faktury'],
  ]);

  it('translates what the catalog has, keeping shape, arrays and the rest in English', () => {
    const out = applyCatalog(english, catalog, ['one', 'few', 'many', 'other']);
    expect(out.title).toBe('Faktury');
    expect(out.nested.save).toBe('Zapisz');
    expect(out.nested.untouched).toBe('Not translated');
    expect(out.nested.list).toEqual(['One', 'Dwa']);
  });

  it('gives a plural group the categories of the language, not of English', () => {
    expect(applyCatalog(english, catalog, ['one', 'few', 'many', 'other']).count).toEqual({
      one: '{count} faktura',
      few: '{count} faktury',
      many: '{count} faktur',
      other: '{count} faktury',
    });
    expect(applyCatalog(english, catalog, ['one', 'other']).count).toEqual({
      one: '{count} faktura',
      other: '{count} faktury',
    });
  });

  it('keeps the English group when the catalog has no `other` for it', () => {
    expect(applyCatalog(english, new Map(), ['one', 'other']).count).toEqual(english.count);
  });

  it('does not change the tree it was given', () => {
    const copy = structuredClone(english);
    applyCatalog(english, catalog, ['one', 'other']);
    expect(english).toEqual(copy);
  });
});

describe('plural groups and units', () => {
  it('knows a plural group from an object that merely has an `other` key', () => {
    expect(isPluralForms({ one: 'a', other: 'b' })).toBe(true);
    expect(isPluralForms({ other: 'b' })).toBe(true);
    expect(isPluralForms({ one: 'a' })).toBe(false);
    expect(isPluralForms({ other: 'b', title: 'c' })).toBe(false);
    expect(isPluralForms({ other: 1 })).toBe(false);
  });

  it('collects strings and plural groups once, however often they appear', () => {
    const units = collectUnits({ a: 'Save', b: { c: 'Save', d: { one: 'x', other: 'y' } }, e: ['Save', 'Open'] });
    expect([...units.strings].sort()).toEqual(['Open', 'Save']);
    expect(units.plurals.size).toBe(1);
  });
});

describe('pluralCategoriesFor', () => {
  it('lists what whole numbers need, and always `other`', () => {
    expect(pluralCategoriesFor('en-US')).toEqual(['one', 'other']);
    expect(pluralCategoriesFor('pl-PL')).toEqual(['one', 'few', 'many', 'other']);
    expect(pluralCategoriesFor('ru-RU')).toEqual(['one', 'few', 'many', 'other']);
    expect(pluralCategoriesFor('cs-CZ')).toEqual(['one', 'few', 'other']);
    expect(pluralCategoriesFor('ga-IE')).toEqual(['one', 'two', 'few', 'many', 'other']);
    expect(pluralCategoriesFor('lv-LV')).toEqual(['zero', 'one', 'other']);
    expect(pluralCategoriesFor('sl-SI')).toEqual(['one', 'two', 'few', 'other']);
  });
});

describe('the language registry', () => {
  it('registers the 40 languages and offers the finished ones, English first, in the pickers', () => {
    expect(languages).toHaveLength(40);
    expect(pickerLanguages[0]).toBe('en');
    expect(pickerLanguages).toEqual(expect.arrayContaining(['nl', 'es', 'fr', 'de', 'it', 'pl', 'pt', 'el', 'fi', 'sr', 'la']));
    // A language whose memory is not complete is experimental: registered, but out of the pickers.
    expect(pickerLanguages.filter((language) => localeConfig[language].experimental)).toEqual([]);
    expect(pickerLanguages).toHaveLength(languages.filter((language) => !localeConfig[language].experimental).length);
  });

  it('gives each language an Intl tag the runtime can format with', () => {
    for (const language of languages) {
      const tag = localeConfig[language].intlLocale;
      expect(Intl.NumberFormat.supportedLocalesOf([tag]).length, `${language} ${tag}`).toBeGreaterThan(0);
    }
  });

  it('resolves tags from browsers and headers to a language', () => {
    expect(resolveLanguage('nb-NO')).toBe('no');
    expect(resolveLanguage('nn')).toBe('no');
    expect(resolveLanguage('sr-Latn-RS')).toBe('sr');
    expect(resolveLanguage('PT_br')).toBe('pt');
    expect(resolveLanguage('cnr-ME')).toBe('cnr');
    expect(resolveLanguage('sv-FI')).toBe('sv');
    expect(resolveLanguage('zh-CN')).toBeUndefined();
    // Automatic detection finds every offered language (`stableOnly` skips the experimental ones).
    expect(resolveLanguage('pl-PL', { stableOnly: true })).toBe('pl');
    expect(resolveLanguage('de-AT', { stableOnly: true })).toBe('de');
    expect(resolveLanguage('')).toBeUndefined();
    expect(resolveLanguage(undefined)).toBeUndefined();
  });
});

const HAND_KEPT = new Set(['en', 'nl', 'es', 'fr', 'pt']);
const placeholders = (text: string): string => (text.match(/\{[A-Za-z0-9_]+\}/g) ?? []).sort().join(' ');

/** Walks a translated tree beside English; returns what differs in shape or placeholders. */
function differences(translated: unknown, english: unknown, path: string, out: string[]): void {
  if (typeof english === 'string') {
    if (typeof translated !== 'string') out.push(`${path}: not a string`);
    else if (placeholders(translated) !== placeholders(english)) out.push(`${path}: placeholders`);
  } else if (Array.isArray(english)) {
    if (!Array.isArray(translated) || translated.length !== english.length) out.push(`${path}: array`);
    else english.forEach((item, i) => differences(translated[i], item, `${path}[${i}]`, out));
  } else if (isPluralForms(english)) {
    if (!isPluralForms(translated)) out.push(`${path}: not a plural group`);
    else for (const form of Object.values(translated)) if (typeof form !== 'string') out.push(`${path}: form`);
  } else if (english && typeof english === 'object') {
    const keys = Object.keys(english);
    if (!translated || typeof translated !== 'object' || Object.keys(translated).join() !== keys.join()) {
      out.push(`${path}: keys`);
      return;
    }
    for (const key of keys) {
      differences((translated as Record<string, unknown>)[key], (english as Record<string, unknown>)[key], `${path}.${key}`, out);
    }
  }
}

describe('the translation memories', () => {
  const memoryLanguages = languages.filter((language) => !HAND_KEPT.has(language));

  it('has a language for every memory, none for English', () => {
    expect(memoryLanguages).toHaveLength(35);
    expect(memoryLanguages).not.toContain('en');
  });

  // Loads every catalog (about 40k entries each) and applies it to the English tree.
  it('applies to English without changing its shape or dropping a placeholder', { timeout: 120_000 }, async () => {
    for (const language of memoryLanguages) {
      const bundle = await loadLocale(language);
      const found: string[] = [];
      differences(bundle, en, language, found);
      expect(found.slice(0, 5), language).toEqual([]);
    }
  });
});
