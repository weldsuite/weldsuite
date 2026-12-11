import { describe, expect, it } from 'vitest';

import en from './en.json';

type Messages = Record<string, { message: string }>;

const files = import.meta.glob<Messages>('./*.json', { eager: true, import: 'default' });
const PLURAL = /^(.+)_(zero|one|two|few|many|other)$/;

/** English's messages that are not a form of a count, and the base of each count. */
const plain = Object.keys(en).filter((key) => !PLURAL.test(key));
const counts = [...new Set(Object.keys(en).flatMap((key) => PLURAL.exec(key)?.[1] ?? []))];

describe('the extension languages', () => {
  it('ships English, Dutch and the 38 languages the translation memory writes', () => {
    // Norwegian is there twice: `nb` (Chrome's own name) and `no` (the Web Store's).
    expect(Object.keys(files)).toHaveLength(41);
    expect(Object.keys(files)).toEqual(expect.arrayContaining(['./pt_BR.json', './nb.json', './no.json', './de.json']));
  });

  for (const [file, messages] of Object.entries(files)) {
    it(`${file} has every message, each count with its other form`, () => {
      expect(Object.keys(messages)).toEqual(expect.arrayContaining(plain));
      for (const base of counts) expect(messages[`${base}_other`], `${file} ${base}`).toBeDefined();
    });

    it(`${file} names its own language as a BCP 47 tag`, () => {
      const tag = messages.language?.message ?? '';
      expect(() => Intl.getCanonicalLocales(tag)).not.toThrow();
      expect(tag.length).toBeGreaterThan(1);
    });

    it(`${file} keeps every value placeholder of the English`, () => {
      for (const key of plain) {
        const wanted = (en as Messages)[key]?.message.match(/\$\d/g)?.sort() ?? [];
        expect(messages[key]?.message.match(/\$\d/g)?.sort() ?? [], `${file} ${key}`).toEqual(wanted);
      }
    });
  }
});
