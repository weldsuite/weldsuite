/**
 * What the forward form takes and what the forwards API refuses
 * (rust/modules/host/src/forwards.rs). The server checks it all again.
 */

import { isApiError } from '@weldsuite/api-client';
import type {
  DnsRecordInTheWay,
  DomainForwardHost,
} from '@weldsuite/core-api-client/schemas/domain-forwards';

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The host name to forward from what was typed as the name: nothing or `@`
 * is the domain itself, `shop` and `shop.acme.com` are the same. `null` when
 * it isn't a name.
 */
export function forwardHostname(typed: string, domain: string): string | null {
  const name = typed.trim().toLowerCase().replace(/\.$/, '');
  if (name === '' || name === '@' || name === domain) return domain;
  const sub = name.endsWith(`.${domain}`) ? name.slice(0, -domain.length - 1) : name;
  return sub.split('.').every((label) => LABEL.test(label)) ? `${sub}.${domain}` : null;
}

/** The target as a web address, `https://` added when it has no scheme; `null` when it isn't one. */
export function forwardTarget(typed: string): string | null {
  const text = typed.trim();
  if (text === '') return null;
  const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  const url = URL.canParse(address) ? new URL(address) : null;
  const web = url && (url.protocol === 'https:' || url.protocol === 'http:');
  return web && url.hostname.includes('.') && !url.username && !url.password ? url.href : null;
}

/** The DNS records a 409 says are in the way of a forward, else `null`. */
export function recordsInTheWay(err: unknown): DnsRecordInTheWay[] | null {
  if (!isApiError(err) || err.status !== 409) return null;
  const { error } = (err.body ?? {}) as {
    error?: { code?: string; details?: { records?: DnsRecordInTheWay[] } };
  };
  return error?.code === 'DNS_RECORDS_IN_THE_WAY' ? (error.details?.records ?? []) : null;
}

export type ForwardStep = 'ready' | 'waiting' | 'missing' | 'failed';

/** Where a host name's two steps stand: its DNS records and its certificate. */
export function forwardSteps(host: DomainForwardHost): { dns: ForwardStep; certificate: ForwardStep } {
  let certificate: ForwardStep = 'waiting';
  if (host.status === 'active') certificate = 'ready';
  else if (host.status === 'failed') certificate = 'failed';
  return { dns: host.dnsReady ? 'ready' : 'missing', certificate };
}
