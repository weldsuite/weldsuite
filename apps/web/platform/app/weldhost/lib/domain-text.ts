import type { useI18n } from '@/lib/i18n/provider';
import type { DnsRecordLock } from '@/hooks/queries/use-host-queries';
import { getAppName } from '@/lib/apps/app-registry';
import { publicDomainRegistrar } from '@weldsuite/core-api-client/schemas/domains';

/**
 * What the server says about a domain (its registrar, the zone's status, why a
 * record is locked) in the user's language, for the domain page, the panel and
 * the lists alike.
 */

type HostTexts = ReturnType<typeof useI18n>['t']['host'];

const DAY_MS = 86_400_000;

/** The registrar's name; a domain added without one is stored as `external`. */
export function registrarLabel(registrar: string | null | undefined, th: HostTexts): string {
  const name = publicDomainRegistrar(registrar);
  return name.toLowerCase() === 'external' ? th.domainDetail.otherRegistrar : name;
}

/** The registrar inside a sentence: "at GoDaddy", "at your registrar". */
export function registrarInSentence(registrar: string | null | undefined, th: HostTexts): string {
  return !registrar || registrar.toLowerCase() === 'external' ? th.domainDetail.yourRegistrar : registrar;
}

/** The status of the DNS zone (`active`, `pending`, `disabled`, `error`). */
export function zoneStatusLabel(status: string, th: HostTexts): string {
  const labels: Record<string, string> = {
    active: th.domainsList.statusActive,
    pending: th.domainsList.statusPending,
    disabled: th.common.disabled,
    error: th.domainDetail.zoneError,
  };
  return labels[status] ?? status;
}

/** Why a DNS record is locked. The stored reason is English, so a known purpose is written here. */
export function lockReasonText(lock: DnsRecordLock, th: HostTexts): string {
  if (lock.source === 'user') return lock.reason;
  const td = th.domainDetail;
  const reasons: Record<string, string> = {
    mx: td.lockMx,
    spf: td.lockSpf,
    dkim: td.lockDkim,
    verification: td.lockVerification,
  };
  const known = lock.source === 'weldmail' && lock.purpose ? reasons[lock.purpose] : undefined;
  return known ?? td.lockOther.replace('{source}', getAppName(lock.source, lock.source));
}

/** Whether the registration has run out: its status says so, or its date has passed. */
export function isDomainExpired(
  domain: { status?: string | null; expiresAt?: string | null },
  now: number = Date.now(),
): boolean {
  return domain.status === 'expired' || (!!domain.expiresAt && new Date(domain.expiresAt).getTime() <= now);
}

/** Whole days from now to the expiry date: negative once a full day has passed since. `null` without a date. */
export function daysUntilExpiry(expiresAt: string | null | undefined, now: number = Date.now()): number | null {
  if (!expiresAt) return null;
  const days = (new Date(expiresAt).getTime() - now) / DAY_MS;
  // `+ 0` turns the -0 of the last hours into 0.
  return Number.isNaN(days) ? null : Math.trunc(days) + 0;
}

/** "Expired 3d ago", or just "Expired" on the first day. */
export function expiredLabel(days: number, th: HostTexts): string {
  return days < 0 ? th.domainDetail.expiredDaysAgo.replace('{days}', String(-days)) : th.domainsList.statusExpired;
}
