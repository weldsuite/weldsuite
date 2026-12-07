import { describe, expect, it } from 'vitest';
import { personSeedFromQuery } from './person-seed';

describe('personSeedFromQuery', () => {
  it('splits a typed name into first and last name', () => {
    expect(personSeedFromQuery('  Jane Marie Doe ')).toEqual({
      firstName: 'Jane',
      lastName: 'Marie Doe',
      email: '',
    });
  });

  it('fills the email and guesses a name from the local part', () => {
    expect(personSeedFromQuery('jane.doe@acme.com')).toEqual({
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane.doe@acme.com',
    });
  });

  it('keeps both the display name and the address from "Name <email>"', () => {
    expect(personSeedFromQuery('Ada Lovelace <ada@analytical.dev>')).toEqual({
      firstName: 'Ada',
      lastName: 'Lovelace',
      email: 'ada@analytical.dev',
    });
  });

  it('reads "<email>" without a name, and ignores spacing around the brackets', () => {
    expect(personSeedFromQuery('<ada@analytical.dev>')).toEqual({ firstName: '', lastName: '', email: 'ada@analytical.dev' });
    expect(personSeedFromQuery('Ada   < ada@analytical.dev >')).toEqual({
      firstName: 'Ada',
      lastName: '',
      email: 'ada@analytical.dev',
    });
  });

  it('treats text that is not "Name <email>" or an email as a name', () => {
    expect(personSeedFromQuery('Ada <not-an-email>')).toEqual({ firstName: 'Ada', lastName: '<not-an-email>', email: '' });
    expect(personSeedFromQuery('a <b> c@d.com')).toEqual({ firstName: 'a', lastName: '<b> c@d.com', email: '' });
    expect(personSeedFromQuery('Ada <ada@x.dev> >')).toEqual({ firstName: 'Ada', lastName: '<ada@x.dev> >', email: '' });
    expect(personSeedFromQuery('Ada ada@x.dev>')).toEqual({ firstName: 'Ada', lastName: 'ada@x.dev>', email: '' });
  });

  it('only reads a single-line name before "<email>"', () => {
    expect(personSeedFromQuery('Ada\nLovelace <ada@x.dev>')).toEqual({
      firstName: 'Ada',
      lastName: 'Lovelace <ada@x.dev>',
      email: '',
    });
  });

  it.each(['a@b.c', 'first.last@sub.example.co.uk', 'a@b..c', 'a@b.c.'])('takes %j as an email', (query) => {
    expect(personSeedFromQuery(query).email).toBe(query);
  });

  it.each(['a@.c', 'a@b.', 'a@bc', '@b.c', 'a@b@c.d', 'a b@c.d'])('does not take %j as an email', (query) => {
    expect(personSeedFromQuery(query).email).toBe('');
  });

  it('handles long adversarial queries quickly', () => {
    const inputs = [
      `!@!.${'!.'.repeat(50_000)}`,
      `${' '.repeat(50_000)}<x`,
      `a${' '.repeat(50_000)}<b@c.d>`,
      '<'.repeat(50_000),
    ];
    const start = performance.now();
    for (const input of inputs) personSeedFromQuery(input);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('returns empty fields for a blank query', () => {
    expect(personSeedFromQuery('   ')).toEqual({
      firstName: '',
      lastName: '',
      email: '',
    });
  });
});