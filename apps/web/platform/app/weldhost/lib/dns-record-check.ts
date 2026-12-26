/**
 * Whether a DNS record's name and value fit its type, checked in the form so a
 * person reads what to change. The DNS host's own answer to a hostname in an A
 * record is "has invalid syntax". The server checks the same things
 * (`rust/crates/host-domain/src/record_check.rs`): change both together.
 */

import { z } from 'zod';

/** The messages, from `t.host.domainDetail`. */
export interface DnsRecordCheckTranslations {
  invalidRecordName: string;
  invalidIpv4: string;
  invalidIpv6: string;
  /** `{type}` is the record's type. */
  invalidHostname: string;
  invalidSrv: string;
  invalidCaa: string;
}

export interface DnsRecordProblem {
  field: 'name' | 'value';
  message: string;
}

const ipv4 = z.ipv4();
const ipv6 = z.ipv6();

/** Letters outside ASCII pass: whether the DNS host takes them is its call. */
const LABEL = /^[\p{L}\p{N}_-]{1,63}$/u;

/** Labels of 1 to 63 characters, 253 in all, with or without the final dot. */
function isDnsName(name: string): boolean {
  const bare = name.endsWith('.') ? name.slice(0, -1) : name;
  return bare.length <= 253 && bare.split('.').every((label) => LABEL.test(label));
}

/** A hostname (`@` is the domain itself), not an address. */
function isHostname(host: string): boolean {
  return host === '@' || (isDnsName(host) && !ipv4.safeParse(host.replace(/\.$/, '')).success);
}

/** A host an MX or SRV record points at, or `.` for none. */
function isTarget(host: string): boolean {
  return host === '.' || isHostname(host);
}

function isWholeNumber(text: string, max: number): boolean {
  return /^\d+$/.test(text) && Number(text) <= max;
}

/** `@`, a name in the zone or a full one, with `*` as its first label or its only one. */
function isRecordName(name: string): boolean {
  return name === '@' || name === '*' || isDnsName(name.replace(/^\*\./, ''));
}

/** `mail.example.com`, with or without its priority in front. */
function isMailServer(parts: string[]): boolean {
  if (parts.length === 2 && !isWholeNumber(parts[0], 65535)) return false;
  return parts.length <= 2 && isTarget(parts[parts.length - 1]);
}

/** `priority weight port target`; the priority may be left out when it has its own field. */
function isService(parts: string[], hasPriority: boolean): boolean {
  if (parts.length !== 4 && !(parts.length === 3 && hasPriority)) return false;
  return parts.slice(0, -1).every((part) => isWholeNumber(part, 65535)) && isTarget(parts[parts.length - 1]);
}

/** `flags tag value`. */
function isAuthorization(parts: string[]): boolean {
  return parts.length >= 3 && isWholeNumber(parts[0], 255) && /^[a-z0-9]+$/i.test(parts[1]);
}

function valueProblem(
  record: { type: string; value: string; hasPriority: boolean },
  messages: DnsRecordCheckTranslations,
): string | null {
  const value = record.value.trim();
  const parts = value.split(/\s+/);
  switch (record.type) {
    case 'A':
      return ipv4.safeParse(value).success ? null : messages.invalidIpv4;
    case 'AAAA':
      return ipv6.safeParse(value).success ? null : messages.invalidIpv6;
    case 'CNAME':
    case 'NS':
      return isHostname(value) ? null : messages.invalidHostname.replace('{type}', record.type);
    case 'MX':
      return isMailServer(parts) ? null : messages.invalidHostname.replace('{type}', record.type);
    case 'SRV':
      return isService(parts, record.hasPriority) ? null : messages.invalidSrv;
    case 'CAA':
      return isAuthorization(parts) ? null : messages.invalidCaa;
    default:
      return null;
  }
}

/** What is wrong with a record, field by field; empty when nothing is. */
export function dnsRecordProblems(
  record: { type: string; name: string; value: string; hasPriority: boolean },
  messages: DnsRecordCheckTranslations,
): DnsRecordProblem[] {
  const problems: DnsRecordProblem[] = [];
  if (!isRecordName(record.name.trim())) {
    problems.push({ field: 'name', message: messages.invalidRecordName });
  }
  const value = valueProblem(record, messages);
  if (value) problems.push({ field: 'value', message: value });
  return problems;
}
