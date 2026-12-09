import { describe, expect, it } from 'vitest';
import {
  PLURAL_ORDER,
  applyCatalog,
  catalogToModule,
  catalogToText,
  collectUnits,
  hashText,
  isPluralForms,
  parseCatalog,
  pluralCategoriesFor,
  pluralKey,
} from './translation-memory';

describe('hashText', () => {
  it('is stable, base 36 and different for different texts', () => {
    expect(hashText('Save')).toBe(hashText('Save'));
    expect(hashText('Save')).toMatch(/^[0-9a-z]+$/);
    expect(hashText('Save')).not.toBe(hashText('save'));
    expect(hashText('')).toMatch(/^[0-9a-z]+$/);
  });
});

describe('isPluralForms and pluralKey', () => {
  it('recognises a plural group: plural categories only, `other` present, all strings', () => {
    expect(isPluralForms({ one: '1 file', other: '{count} files' })).toBe(true);
    expect(isPluralForms({ other: 'files' })).toBe(true);
    expect(isPluralForms({ one: '1 file' })).toBe(false);
    expect(isPluralForms({ other: 'files', title: 'x' })).toBe(false);
    expect(isPluralForms({ other: 3 })).toBe(false);
    expect(isPluralForms({})).toBe(false);
    expect(isPluralForms(['other'])).toBe(false);
    expect(isPluralForms('other')).toBe(false);
    expect(isPluralForms(null)).toBe(false);
  });

  it('keys a group by its forms in category order, whatever order they were written in', () => {
    const a = pluralKey({ one: '1 file', other: '{count} files' });
    const b = pluralKey({ other: '{count} files', one: '1 file' });
    expect(a).toBe(b);
    expect(a).not.toBe(pluralKey({ one: '1 file', other: '{count} documents' }));
  });
});

describe('pluralCategoriesFor', () => {
  it('lists the categories whole numbers reach, `other` last', () => {
    expect(pluralCategoriesFor('en-US')).toEqual(['one', 'other']);
    expect(pluralCategoriesFor('ja-JP')).toEqual(['other']);
    expect(pluralCategoriesFor('pl-PL')).toEqual(['one', 'few', 'many', 'other']);
    expect(pluralCategoriesFor('ru-RU')).toEqual(['one', 'few', 'many', 'other']);
    expect(pluralCategoriesFor('cs-CZ')).toEqual(['one', 'few', 'other']);
    expect(pluralCategoriesFor('ga-IE')).toEqual(['one', 'two', 'few', 'many', 'other']);
    expect(pluralCategoriesFor('ar')).toEqual(['zero', 'one', 'two', 'few', 'many', 'other']);
  });

  it('falls back to one and other for a tag Intl rejects', () => {
    expect(pluralCategoriesFor('not a locale!')).toEqual(['one', 'other']);
  });

  it('only returns known categories, in the written order', () => {
    for (const tag of ['en', 'fr', 'lv', 'lt', 'sl', 'mt', 'ro']) {
      const categories = pluralCategoriesFor(tag);
      expect(categories.at(-1)).toBe('other');
      expect(categories).toEqual(PLURAL_ORDER.filter((category) => categories.includes(category)));
    }
  });
});

describe('a catalog as text', () => {
  it('writes sorted lines and reads them back, escaping backslashes and newlines', () => {
    const entries = new Map([
      ['b2', 'two\nlines'],
      ['a1', String.raw`back\slash`],
      ['c3', 'plain'],
    ]);
    const text = catalogToText(entries);
    expect(text.split('\n')).toEqual([String.raw`a1 back\\slash`, String.raw`b2 two\nlines`, 'c3 plain']);
    expect(parseCatalog(text)).toEqual(entries);
  });

  it('writes a Windows line break as a newline and keeps leading spaces of a value', () => {
    expect(catalogToText(new Map([['k', 'a\r\nb']]))).toBe(String.raw`k a\nb`);
    expect(parseCatalog('k  two spaces').get('k')).toBe(' two spaces');
  });

  it('skips a line without a key or a value', () => {
    const parsed = parseCatalog(['', 'novalue', ' leading', 'ok fine'].join('\n'));
    expect([...parsed.keys()]).toEqual(['ok']);
    expect(parsed.get('ok')).toBe('fine');
  });

  it('wraps the lines in a module that escapes what a template literal would read', () => {
    const entries = new Map([
      ['a', 'cost `5` ${price}'],
      ['b', String.raw`C:\temp`],
    ]);
    const source = catalogToModule(entries, '// header');
    expect(source.startsWith('// header\nexport default `')).toBe(true);
    expect(source).toContain('\\`5\\`');
    expect(source).toContain('\\${price}');
    // Evaluating the module's template literal gives the catalog text back.
    const literal = source.slice(source.indexOf('`'), source.lastIndexOf('`') + 1);
    const evaluated = new Function(`return ${literal};`)() as string;
    expect(parseCatalog(evaluated)).toEqual(entries);
  });
});

describe('applyCatalog', () => {
  const en = {
    save: 'Save',
    nested: { cancel: 'Cancel', list: ['One', 'Two'] },
    count: 7,
    files: { one: '{count} file', other: '{count} files' },
  };

  it('replaces what the catalog translates and keeps the shape', () => {
    const catalog = new Map([
      [hashText('Save'), 'Opslaan'],
      [hashText('Two'), 'Twee'],
    ]);
    const out = applyCatalog(en, catalog, ['one', 'other']);
    expect(out.save).toBe('Opslaan');
    expect(out.nested.cancel).toBe('Cancel');
    expect(out.nested.list).toEqual(['One', 'Twee']);
    expect(out.count).toBe(7);
    expect(out.files).toBe(en.files);
  });

  it('builds a plural group from the categories the language needs', () => {
    const key = pluralKey(en.files);
    const catalog = new Map([
      [`${key}.one`, '{count} plik'],
      [`${key}.few`, '{count} pliki'],
      [`${key}.many`, '{count} plików'],
      [`${key}.other`, '{count} pliku'],
    ]);
    const out = applyCatalog(en, catalog, ['one', 'few', 'many', 'other']);
    expect(out.files).toEqual({ one: '{count} plik', few: '{count} pliki', many: '{count} plików', other: '{count} pliku' });
    // A category the language does not use is left out.
    const german = applyCatalog(en, catalog, ['one', 'other']);
    expect(german.files).toEqual({ one: '{count} plik', other: '{count} pliku' });
  });

  it('keeps the English group when the catalog has no `other` for it', () => {
    const key = pluralKey(en.files);
    const out = applyCatalog(en, new Map([[`${key}.one`, '{count} plik']]), ['one', 'other']);
    expect(out.files).toBe(en.files);
  });

  it('does not change the English tree it was given', () => {
    applyCatalog(en, new Map([[hashText('Save'), 'Opslaan']]), ['one', 'other']);
    expect(en.save).toBe('Save');
  });
});

describe('collectUnits', () => {
  it('collects distinct strings and plural groups, leaving numbers and structure alone', () => {
    const tree = {
      a: 'Save',
      b: { c: 'Save', d: ['Cancel', 'Delete'] },
      n: 4,
      files: { one: '{count} file', other: '{count} files' },
    };
    const units = collectUnits(tree);
    expect([...units.strings].sort()).toEqual(['Cancel', 'Delete', 'Save']);
    expect([...units.plurals.keys()]).toEqual([pluralKey(tree.files)]);
  });

  it('adds to the units it is given', () => {
    const into = collectUnits({ a: 'One' });
    const same = collectUnits({ b: 'Two' }, into);
    expect(same).toBe(into);
    expect([...same.strings]).toEqual(['One', 'Two']);
  });
});
