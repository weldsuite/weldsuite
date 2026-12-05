import { describe, expect, it } from 'vitest';
import { fileLocale } from './use-sheet-files';

describe('fileLocale', () => {
  it("reads and writes files in the reader's language when files have it", () => {
    expect(fileLocale('en')).toBe('en');
    expect(fileLocale('nl')).toBe('nl');
    expect(fileLocale('es')).toBe('es');
    expect(fileLocale('fr')).toBe('fr');
  });

  it('uses English for any other language', () => {
    expect(fileLocale('de')).toBe('en');
    expect(fileLocale('')).toBe('en');
  });
});
