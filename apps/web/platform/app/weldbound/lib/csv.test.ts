import { describe, expect, it } from 'vitest';
import { chunk, detectDelimiter, guessMapping, isPlausibleEmail, parseCsv, prepareImportRows, splitTags } from './csv';

describe('parseCsv', () => {
  it('parses plain rows and skips empty lines', () => {
    expect(parseCsv('a,b\n1,2\n\n3,4\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('handles CRLF, CR and a missing final line break', () => {
    expect(parseCsv('a,b\r\n1,2\r3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('handles quotes, doubled quotes, delimiters and line breaks inside quotes', () => {
    expect(parseCsv('name,note\n"Doe, Jane","said ""hi""\nthere"\n')).toEqual([
      ['name', 'note'],
      ['Doe, Jane', 'said "hi"\nthere'],
    ]);
  });

  it('drops a byte order mark and keeps empty cells', () => {
    expect(parseCsv('﻿email,first,last\na@b.nl,,Smith')).toEqual([
      ['email', 'first', 'last'],
      ['a@b.nl', '', 'Smith'],
    ]);
  });

  it('keeps a quoted empty cell and an empty last cell', () => {
    expect(parseCsv('a,b,c\n"",x,')).toEqual([
      ['a', 'b', 'c'],
      ['', 'x', ''],
    ]);
  });

  it('takes the rest of the text as one cell for an unterminated quote', () => {
    expect(parseCsv('a,b\n1,"2,3\n')).toEqual([
      ['a', 'b'],
      ['1', '2,3\n'],
    ]);
  });

  it('returns nothing for an empty file', () => {
    expect(parseCsv('')).toEqual([]);
    expect(parseCsv('\n\n')).toEqual([]);
  });

  it('detects semicolons and tabs, ignoring delimiters in quotes', () => {
    expect(detectDelimiter('email;naam\na@b.nl;Jan')).toBe(';');
    expect(detectDelimiter('email\tname\n')).toBe('\t');
    expect(detectDelimiter('"a;b;c",d\n')).toBe(',');
    expect(parseCsv('email;naam\na@b.nl;Jan')).toEqual([
      ['email', 'naam'],
      ['a@b.nl', 'Jan'],
    ]);
  });
});

describe('guessMapping', () => {
  it('finds the columns by header name in several languages', () => {
    expect(guessMapping(['E-mail', 'Voornaam', 'Achternaam', 'Tags'])).toEqual({
      email: 0,
      firstName: 1,
      lastName: 2,
      tags: 3,
    });
    expect(guessMapping(['First Name', 'Last_Name', 'Email Address'])).toEqual({
      email: 2,
      firstName: 0,
      lastName: 1,
      tags: null,
    });
  });

  it('leaves unknown columns unmapped', () => {
    expect(guessMapping(['id', 'company'])).toEqual({ email: null, firstName: null, lastName: null, tags: null });
  });
});

describe('prepareImportRows', () => {
  const mapping = { email: 0, firstName: 1, lastName: 2, tags: 3 };

  it('builds rows and reports the rest with their file line', () => {
    const result = prepareImportRows(
      [
        ['jane@example.com', 'Jane', 'Doe', 'vip; news'],
        ['', 'No', 'Email', ''],
        ['not-an-email', 'Bad', '', ''],
        ['JANE@example.com', 'Dup', '', ''],
        ['  bob@example.nl ', '', '', ''],
      ],
      mapping,
    );
    expect(result.rows).toEqual([
      { line: 2, row: { email: 'jane@example.com', firstName: 'Jane', lastName: 'Doe', tags: ['vip', 'news'] } },
      { line: 6, row: { email: 'bob@example.nl' } },
    ]);
    expect(result.rejected).toEqual([
      { line: 3, reason: 'missingEmail', value: '' },
      { line: 4, reason: 'invalidEmail', value: 'not-an-email' },
      { line: 5, reason: 'duplicate', value: 'JANE@example.com' },
    ]);
  });

  it('rejects every row when no email column is mapped', () => {
    const result = prepareImportRows([['a@b.nl']], { email: null, firstName: null, lastName: null, tags: null });
    expect(result.rows).toEqual([]);
    expect(result.rejected).toHaveLength(1);
  });
});

describe('helpers', () => {
  it('checks emails plausibly', () => {
    expect(isPlausibleEmail('a@b.co')).toBe(true);
    expect(isPlausibleEmail('a@b')).toBe(false);
    expect(isPlausibleEmail('a b@c.nl')).toBe(false);
  });

  it('splits tags without duplicates', () => {
    expect(splitTags('a, b;a|c,,')).toEqual(['a', 'b', 'c']);
  });

  it('chunks into batches of at most 1000', () => {
    const items = Array.from({ length: 2500 }, (_, i) => i);
    expect(chunk(items).map((b) => b.length)).toEqual([1000, 1000, 500]);
    expect(chunk(items, 5000).map((b) => b.length)).toEqual([1000, 1000, 500]);
    expect(chunk([], 10)).toEqual([]);
  });
});
