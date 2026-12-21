import { describe, expect, it } from 'vitest';
import { maskText } from './autocapture';

describe('maskText', () => {
  it('masks an address, punctuation and all', () => {
    expect(maskText('Mail jane@acme.com today')).toBe('Mail * today');
    expect(maskText('Write to (jane@acme.com)')).toBe('Write to *');
  });

  it('masks an address that ends a sentence with a dot', () => {
    expect(maskText('Mail support@acme.com.')).toBe('Mail *');
  });

  it('masks several addresses run together', () => {
    expect(maskText('cc a@x.com,b@y.com')).toBe('cc *');
  });

  it('leaves words that only look a bit like an address', () => {
    expect(maskText('Follow @weldsuite')).toBe('Follow @weldsuite');
    expect(maskText('a@b and a@.com and a@b.')).toBe('a@b and a@.com and a@b.');
  });

  it('masks runs of 4 or more digits, and digit groups as one', () => {
    expect(maskText('Pay 4242 4242 4242 4242, order 123')).toBe('Pay *, order 123');
    expect(maskText('Order 2026 of 12')).toBe('Order * of 12');
  });

  it("masks an IBAN's account number, with or without spaces", () => {
    expect(maskText('Pay to NL91ABNA0417164300 today')).toBe('Pay to NL91ABNA* today');
    expect(maskText('Pay to NL91 ABNA 0417 1643 00 today')).toBe('Pay to NL91 ABNA * today');
    expect(maskText('Pay to BE68 5390 0754 7034')).toBe('Pay to BE*');
  });

  it('masks BSNs and phone numbers written in groups', () => {
    expect(maskText('BSN 123-45-678')).toBe('BSN *');
    expect(maskText('BSN 123.456.782')).toBe('BSN *');
    expect(maskText('Call +31 6 12 34 56 78 now')).toBe('Call * now');
    expect(maskText('Call 020-123 45 67')).toBe('Call *');
  });

  it('leaves prices, short numbers and times alone', () => {
    expect(maskText('€ 12,50 for 3 items at 10:30')).toBe('€ 12,50 for 3 items at 10:30');
  });
});
