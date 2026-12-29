import { afterEach, describe, expect, it } from 'vitest';
import { parseTypedNumber, typedCents, typedCentsText, typedNumberText } from './typed-amount';
import { setWorkspaceFormat } from './workspace-format';

afterEach(() => setWorkspaceFormat({}));

describe('amounts typed with a Dutch company', () => {
  it('reads the notation the page prints', () => {
    setWorkspaceFormat({ moneyLocale: 'nl-NL' });
    expect(parseTypedNumber('1.234,56')).toBe(1234.56);
    expect(parseTypedNumber('1.234')).toBe(1234);
    expect(parseTypedNumber('1234.56')).toBe(1234.56);
    expect(typedCents('1.234,56')).toBe(123456);
    expect(typedCents('1.234')).toBe(123400);
  });

  it('starts a field with a number that reads back as the same number', () => {
    setWorkspaceFormat({ moneyLocale: 'nl-NL' });
    expect(typedNumberText('1.1250')).toBe('1,125');
    expect(parseTypedNumber(typedNumberText('1.1250'))).toBe(1.125);
    expect(typedCentsText(375000)).toBe('3750,00');
    expect(typedCents(typedCentsText(375000))).toBe(375000);
  });
});

describe('amounts typed with an American company', () => {
  it('reads the notation the page prints', () => {
    setWorkspaceFormat({ moneyLocale: 'en-US' });
    expect(typedCents('1,234.56')).toBe(123456);
    expect(typedCents('12.34')).toBe(1234);
  });
});

it('refuses what is not an amount in cents', () => {
  setWorkspaceFormat({ moneyLocale: 'nl-NL' });
  expect(typedCents('')).toBeNaN();
  expect(typedCents('abc')).toBeNaN();
  expect(typedCents('0,125')).toBeNaN();
  // A large amount keeps its cents.
  expect(typedCents('12.345.678,91')).toBe(1234567891);
});
