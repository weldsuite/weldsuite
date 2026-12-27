import { describe, expect, it } from 'vitest';
import { ApiError } from '@weldsuite/api-client';
import { forwardHostname, forwardSteps, forwardTarget, recordsInTheWay } from './domain-forward';

describe('forwardHostname', () => {
  it.each([
    ['', 'acme.com'],
    ['@', 'acme.com'],
    ['ACME.com.', 'acme.com'],
    ['shop', 'shop.acme.com'],
    ['shop.acme.com', 'shop.acme.com'],
    ['a.b', 'a.b.acme.com'],
  ])('reads %j as %s', (typed, host) => {
    expect(forwardHostname(typed, 'acme.com')).toBe(host);
  });

  it.each(['-shop', 'my shop', '*', 'a..b', 'https://shop'])('refuses %j', (typed) => {
    expect(forwardHostname(typed, 'acme.com')).toBeNull();
  });
});

describe('forwardTarget', () => {
  it('adds https:// to an address without a scheme', () => {
    expect(forwardTarget('www.new.com/shop')).toBe('https://www.new.com/shop');
    expect(forwardTarget(' http://new.com ')).toBe('http://new.com/');
  });

  it.each(['', 'new', 'ftp://new.com', 'https://user:pw@new.com', 'mailto:me@new.com'])(
    'refuses %j',
    (typed) => {
      expect(forwardTarget(typed)).toBeNull();
    },
  );
});

describe('recordsInTheWay', () => {
  const records = [{ type: 'A', name: 'acme.com', value: '198.51.100.7' }];

  it('lists the records of that 409 only', () => {
    const body = { error: { code: 'DNS_RECORDS_IN_THE_WAY', details: { records } } };
    expect(recordsInTheWay(new ApiError('in the way', 409, body))).toEqual(records);
    expect(recordsInTheWay(new ApiError('taken', 409, { error: { code: 'HOST_TAKEN' } }))).toBeNull();
    expect(recordsInTheWay(new Error('offline'))).toBeNull();
  });
});

describe('forwardSteps', () => {
  const host = {
    hostname: 'acme.com', status: 'pending', sslStatus: null, dnsReady: true, lastError: null, lastCheckedAt: null,
  } as const;

  it('tells the DNS records and the certificate apart', () => {
    expect(forwardSteps(host)).toEqual({ dns: 'ready', certificate: 'waiting' });
    expect(forwardSteps({ ...host, status: 'active' })).toEqual({ dns: 'ready', certificate: 'ready' });
    expect(forwardSteps({ ...host, status: 'failed' }).certificate).toBe('failed');
    expect(forwardSteps({ ...host, status: 'active', dnsReady: false }).dns).toBe('missing');
  });
});
