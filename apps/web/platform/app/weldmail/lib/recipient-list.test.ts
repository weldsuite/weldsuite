import { describe, expect, it } from 'vitest';
import { joinRecipientList, parseRecipientList } from './recipient-list';

describe('parseRecipientList', () => {
  it.each([
    ['ann@example.com, bo@example.com;cy@example.com', ['ann@example.com', 'bo@example.com', 'cy@example.com']],
    ['Ann <ann@example.com>, bo@example.com', ['Ann <ann@example.com>', 'bo@example.com']],
    // A half-typed name does not swallow the address after it.
    ['ann, bo@example.com', ['ann', 'bo@example.com']],
    ['', []],
    [' , ; ', []],
  ])('reads %j', (value, expected) => {
    expect(parseRecipientList(value)).toEqual(expected);
  });

  it('reads "surname, first name" from Outlook as one person', () => {
    expect(parseRecipientList('Bakker, Joris ; Kaya, Noor')).toEqual(['Bakker, Joris', 'Kaya, Noor']);
    expect(parseRecipientList('Bakker, Joris <joris@example.com>; Kaya, Noor <noor@example.com>')).toEqual([
      'joris@example.com',
      'noor@example.com',
    ]);
    expect(parseRecipientList('Bakker, Joris <joris@example.com>, Kaya, Noor <noor@example.com>')).toEqual([
      'joris@example.com',
      'noor@example.com',
    ]);
    expect(parseRecipientList('"Bakker, Joris" <joris@example.com>, ann@example.com')).toEqual([
      'joris@example.com',
      'ann@example.com',
    ]);
  });

  it('still splits after a quote that is never closed', () => {
    expect(parseRecipientList('"ann@example.com, bo@example.com')).toEqual(['"ann@example.com', 'bo@example.com']);
  });
});

describe('joinRecipientList', () => {
  it.each([[['ann@example.com', 'bo@example.com']], [['Bakker, Joris', 'Kaya, Noor']], [['Bakker, Joris', 'ann@example.com']]])(
    'reads back as %j',
    (recipients) => {
      expect(parseRecipientList(joinRecipientList(recipients))).toEqual(recipients);
    },
  );

  it('keeps the plain comma list for addresses', () => {
    expect(joinRecipientList(['ann@example.com', 'bo@example.com'])).toBe('ann@example.com, bo@example.com');
  });
});
