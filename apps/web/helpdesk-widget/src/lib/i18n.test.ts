import { afterEach, describe, expect, it } from 'vitest';
import de from '../locales/de.json';
import { en } from '../locales/en';
import { nl } from '../locales/nl';
import languages from './languages.json';
import { detectLocale, fill, intlLocale, loadLanguage, plural, sentAgoText, stringsFor, t, widgetLocale } from './i18n';

const NOW = new Date('2026-11-27T15:00:00Z').getTime();
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe('sentAgoText', () => {
  it('says "Just now" for the first minute', () => {
    expect(sentAgoText(ago(0), NOW)).toBe(t.thread.justNow);
    expect(sentAgoText(ago(59_000), NOW)).toBe('Just now');
  });

  it('counts minutes, then hours, in the short form', () => {
    expect(sentAgoText(ago(2 * MINUTE), NOW)).toBe('2m ago');
    expect(sentAgoText(ago(59 * MINUTE), NOW)).toBe('59m ago');
    expect(sentAgoText(ago(3 * HOUR), NOW)).toBe('3h ago');
  });

  it('says "yesterday" for one day and counts days up to a week', () => {
    expect(sentAgoText(ago(DAY + HOUR), NOW)).toBe('yesterday');
    expect(sentAgoText(ago(4 * DAY), NOW)).toBe('4d ago');
  });

  it('shows the date from a week on', () => {
    expect(sentAgoText('2026-11-17T10:00:00Z', NOW)).toBe('Nov 17');
  });
});

describe('detectLocale', () => {
  it('picks the language of any variant and English when there is none', () => {
    expect(detectLocale(['nl-BE', 'en'])).toBe('nl');
    expect(detectLocale(['en-US'])).toBe('en');
    expect(detectLocale([])).toBe('en');
  });

  it('takes the first of the visitor languages WeldSuite speaks, English when none', () => {
    expect(detectLocale(['de-DE', 'nl'])).toBe('de');
    expect(detectLocale(['ja-JP', 'pl', 'nl'])).toBe('pl');
    expect(detectLocale(['fr-CA', 'de'])).toBe('fr');
    expect(detectLocale(['ja', 'zh-CN'])).toBe('en');
  });

  it('reads Norwegian Bokmål and Nynorsk as Norwegian', () => {
    expect(detectLocale(['nb-NO'])).toBe('no');
    expect(detectLocale(['nn'])).toBe('no');
  });

  it('offers all forty languages', () => {
    expect(Object.keys(languages)).toHaveLength(40);
  });
});

describe('loadLanguage', () => {
  afterEach(async () => {
    await loadLanguage(['en']);
  });

  it('switches to a hand-kept language', async () => {
    await loadLanguage(['nl-NL']);
    expect(widgetLocale()).toBe('nl');
    expect(t).toEqual(nl);
  });

  it('switches to a language from the translation memory, with its Intl tag', async () => {
    await loadLanguage(['de-AT']);
    expect(widgetLocale()).toBe('de');
    expect(intlLocale()).toBe('de-DE');
    expect(t).toEqual(de);
  });

  it('picks the plural form the language has for the count', async () => {
    await loadLanguage(['pl']);
    const files = { one: '{count} plik', few: '{count} pliki', many: '{count} plików', other: '{count} pliku' };
    expect(plural(files, 1)).toBe('1 plik');
    expect(plural(files, 3)).toBe('3 pliki');
    expect(plural(files, 5)).toBe('5 plików');
    expect(plural(files, 1.5)).toBe('1.5 pliku');
  });
});

describe('the memory languages', () => {
  /** Every key path of a tree; a plural group is one path, whatever forms the language has. */
  function paths(tree: unknown, prefix = ''): string[] {
    if (typeof tree !== 'object' || tree === null || Array.isArray(tree)) return [prefix];
    if ('other' in tree) return [prefix];
    return Object.entries(tree).flatMap(([key, value]) => paths(value, `${prefix}.${key}`));
  }

  it('have every string English has', async () => {
    const english = paths(en).sort();
    for (const code of Object.keys(languages) as Array<keyof typeof languages>) {
      expect(paths(await stringsFor(code)).sort(), code).toEqual(english);
    }
  });
});

describe('fill', () => {
  it('fills known placeholders and leaves unknown ones', () => {
    expect(fill('{name} · {when} {other}', { name: 'You', when: 'Just now' })).toBe('You · Just now {other}');
  });
});

describe('plural', () => {
  it('picks the one or other form and fills the count', () => {
    expect(plural(t.attachments.tooMany, 1)).toBe('You can attach up to 1 file');
    expect(plural(t.attachments.tooMany, 10)).toBe('You can attach up to 10 files');
  });
});
