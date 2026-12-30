import { describe, expect, it } from 'vitest';
import { addressParts, addressWarning, browserReason, fileNameFor, parseWebUrl, readLinksOpen, typedAddress } from './web-pages';

const SERVER = 'https://app.weldsuite.eu';

describe('browserReason', () => {
  const reason = (url: string) => browserReason(new URL(url), SERVER);

  it('sends sign-in, payment and meeting pages to the person’s own browser', () => {
    expect(reason('https://accounts.google.com/o/oauth2/v2/auth?x=1')).toBe('sign-in');
    expect(reason('https://login.microsoftonline.com/common')).toBe('sign-in');
    expect(reason('https://checkout.stripe.com/c/pay/1')).toBe('payment');
    expect(reason('https://www.paypal.com/checkoutnow')).toBe('payment');
    expect(reason('https://www.mollie.com/checkout/select-method/1')).toBe('payment');
    expect(reason('https://us02web.zoom.us/j/1')).toBe('meeting');
    expect(reason('https://meet.weldsuite.eu/abc')).toBe('meeting');
  });

  it('leaves other pages alone, look-alikes included', () => {
    for (const url of ['https://example.com/', 'https://www.mollie.com/nl', 'https://notpaypal.com/', 'https://accounts.google.com.evil.example/']) {
      expect(reason(url)).toBeNull();
    }
  });
});

describe('addressWarning', () => {
  const warning = (url: string) => addressWarning(new URL(url));

  it('points out addresses that pretend', () => {
    expect(warning('https://bank.example@evil.example/')).toBe('userinfo');
    expect(warning('http://192.0.2.7/login')).toBe('ip-host');
    expect(warning('http://3221225991/')).toBe('ip-host');
    expect(warning('http://[2001:db8::1]/')).toBe('ip-host');
    // A Cyrillic "а" in it.
    expect(warning('https://аpple.com/')).toBe('lookalike');
  });

  it('is quiet about ordinary ones', () => {
    expect(warning('https://www.example.com/a@b')).toBeNull();
    expect(warning('http://localhost:3000/')).toBeNull();
  });
});

describe('addressParts', () => {
  it('sets apart whose site it is', () => {
    expect(addressParts('https://paypal.com.login.evil.example/a?b=1')).toEqual({ before: 'paypal.com.login.', site: 'evil.example', after: '/a?b=1' });
    expect(addressParts('http://www.acme.co.uk:8080/')).toEqual({ before: 'http://www.', site: 'acme.co.uk:8080', after: '' });
    expect(addressParts('https://192.0.2.7/')).toMatchObject({ before: '', site: '192.0.2.7' });
    expect(addressParts('https://localhost/x')).toMatchObject({ before: '', site: 'localhost', after: '/x' });
  });
});

describe('typedAddress', () => {
  it('takes an address, with or without https://', () => {
    expect(typedAddress(' example.com/a ')).toBe('https://example.com/a');
    expect(typedAddress('http://intranet/')).toBe('http://intranet/');
    expect(typedAddress('acme.com:8080')).toBe('https://acme.com:8080/');
  });

  it('is null for words and other schemes', () => {
    for (const text of ['', 'two words', 'word', 'javascript:alert(1)', 'file:///etc/passwd', 'mailto:a@example.com']) expect(typedAddress(text)).toBeNull();
  });
});

it('parseWebUrl, readLinksOpen and fileNameFor read what they get', () => {
  expect(parseWebUrl('ftp://example.com')).toBeNull();
  expect(readLinksOpen('beside')).toBe('beside');
  expect(readLinksOpen('x')).toBe('tab');
  expect(fileNameFor('Offer: a/b "c"?. ', 'pdf')).toBe('Offer a b c.pdf');
  expect(fileNameFor('///', 'pdf')).toBe('page.pdf');
});
