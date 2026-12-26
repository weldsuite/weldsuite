import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { dnsRecordProblems } from './dns-record-check';

const td = en.host.domainDetail;

function problems(type: string, value: string, over: { name?: string; hasPriority?: boolean } = {}) {
  return dnsRecordProblems({ type, value, name: over.name ?? '@', hasPriority: over.hasPriority ?? false }, td);
}

describe('dnsRecordProblems', () => {
  // The same cases as `rust/crates/host-domain/src/record_check.rs`.
  it.each([
    ['A', ' 203.0.113.7 ', false],
    ['AAAA', '2001:db8::1', false],
    ['CNAME', 'gv-abc.dv.googlehosted.com', false],
    ['CNAME', '_dmarc.example.com.', false],
    ['CNAME', '@', false],
    ['NS', 'ns1.weldhost.com', false],
    ['MX', 'SMTP.GOOGLE.COM', true],
    ['MX', '1 smtp.google.com', false],
    ['MX', '1 smtp.google.com', true],
    ['MX', '.', true],
    ['SRV', '10 5 5060 sip.example.com', false],
    ['SRV', '10 5 5060 sip.example.com', true],
    ['SRV', '5 5060 sip.example.com', true],
    ['CAA', '0 issue letsencrypt.org', false],
    ['CAA', '0 issue "letsencrypt.org"', false],
    ['CAA', '0 issue ";"', false],
    ['TXT', 'anything at all: "quoted", or not', false],
  ])('takes %s %s (priority: %s)', (type, value, hasPriority) => {
    expect(problems(type, value, { hasPriority })).toEqual([]);
  });

  it.each([
    ['A', 'SMTP.GOOGLE.COM', td.invalidIpv4],
    ['A', '2001:db8::1', td.invalidIpv4],
    ['AAAA', '203.0.113.7', td.invalidIpv6],
    ['CNAME', '203.0.113.7', td.invalidHostname.replace('{type}', 'CNAME')],
    ['CNAME', 'https://example.com', td.invalidHostname.replace('{type}', 'CNAME')],
    ['NS', 'ns1..example.com', td.invalidHostname.replace('{type}', 'NS')],
    ['MX', 'ten mail.example.com', td.invalidHostname.replace('{type}', 'MX')],
    ['MX', '10 203.0.113.7', td.invalidHostname.replace('{type}', 'MX')],
    ['SRV', '5 5060 sip.example.com', td.invalidSrv],
    ['SRV', '10 5 70000 sip.example.com', td.invalidSrv],
    ['CAA', 'letsencrypt.org', td.invalidCaa],
    ['CAA', '256 issue letsencrypt.org', td.invalidCaa],
  ])('says what %s %s needs', (type, value, message) => {
    expect(problems(type, value)).toEqual([{ field: 'value', message }]);
  });

  it.each(['@', '*', '*.dev', 'www', '_dmarc', 'ws202611._domainkey', 'www.example.com.'])('takes the name %s', (name) => {
    expect(problems('TXT', 'x', { name })).toEqual([]);
  });

  it.each(['.', 'www example', 'https://example.com', 'a..b', 'a'.repeat(64)])('refuses the name %s', (name) => {
    expect(problems('TXT', 'x', { name })).toEqual([{ field: 'name', message: td.invalidRecordName }]);
  });
});
