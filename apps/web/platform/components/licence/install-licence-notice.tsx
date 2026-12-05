import { useState } from 'react';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import type { RuntimeLicenceConfig } from '@weldsuite/app-api-client/schemas/runtime-config';
import { getRuntimeConfig } from '@/lib/runtime-config';
import { useI18n } from '@/lib/i18n/provider';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import type { Language } from '@/lib/i18n/locales';

/** Show the "expires soon" warning from this many days before the expiry. */
export const LICENCE_WARNING_DAYS = 30;

const DISMISS_KEY = 'weldsuite:install-licence-dismissed';

export type LicenceNotice =
  | { kind: 'expiring'; daysLeft: number; key: string }
  | { kind: 'grace'; expiresAt: string | undefined; readOnlyAt: string | undefined; key: string }
  | { kind: 'expired'; expiresAt: string | undefined; key: string };

/**
 * Which notice the install's licence calls for, if any (ADR OPS-028).
 * Community (no licence), no block, or a valid licence with more than
 * {@link LICENCE_WARNING_DAYS} days left: none. A valid licence without
 * `daysLeft` shows nothing rather than guessing.
 */
export function licenceNoticeFor(licence: RuntimeLicenceConfig | null | undefined): LicenceNotice | null {
  if (!licence) return null;
  switch (licence.state) {
    case 'valid':
      if (licence.daysLeft === undefined || licence.daysLeft > LICENCE_WARNING_DAYS) return null;
      return { kind: 'expiring', daysLeft: Math.max(0, licence.daysLeft), key: `valid:${licence.expiresAt ?? ''}` };
    case 'grace':
      return { kind: 'grace', expiresAt: licence.expiresAt, readOnlyAt: licence.readOnlyAt, key: `grace:${licence.expiresAt ?? ''}` };
    case 'expired':
      return { kind: 'expired', expiresAt: licence.expiresAt, key: `expired:${licence.expiresAt ?? ''}` };
    default:
      return null;
  }
}

/** `5 December 2027` / `5 december 2027`. UTC, because the licence dates are UTC midnights. */
export function formatLicenceDate(iso: string | undefined, language: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(language === 'en' ? 'en-GB' : getIntlLocale(language as Language), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function wasDismissed(key: string): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === key;
  } catch {
    // sessionStorage unavailable: the notice shows on every page load.
    return false;
  }
}

function rememberDismissed(key: string): void {
  try {
    window.sessionStorage.setItem(DISMISS_KEY, key);
  } catch {
    // Non-fatal: the notice comes back on the next page load.
  }
}

/**
 * The install licence's notice for every member (ADR OPS-028), a child of the
 * shell's `FloatingNoticeStack`. A warning before the expiry and during the
 * 30-day grace period, dismissible for the browser session; a non-dismissible
 * alert once the install is read-only. The licence comes from `/config.json`,
 * read once at boot.
 */
export function InstallLicenceNotice() {
  const { t, language, format } = useI18n();
  const [dismissedNow, setDismissedNow] = useState<string | null>(null);

  const notice = licenceNoticeFor(getRuntimeConfig()?.licence);
  if (!notice) return null;
  if (notice.kind !== 'expired' && (dismissedNow === notice.key || wasDismissed(notice.key))) return null;

  const tl = t.platformShell.installLicence;
  const onDismiss = () => {
    rememberDismissed(notice.key);
    setDismissedNow(notice.key);
  };

  if (notice.kind === 'expired') {
    return (
      <InfoBanner variant="danger" title={tl.expiredTitle} data-testid="install-licence-notice">
        {format(tl.expiredBody, { date: formatLicenceDate(notice.expiresAt, language) })}
      </InfoBanner>
    );
  }

  if (notice.kind === 'grace') {
    return (
      <InfoBanner
        variant="warning"
        title={format(tl.graceTitle, { date: formatLicenceDate(notice.expiresAt, language) })}
        dismissible
        onDismiss={onDismiss}
        data-testid="install-licence-notice"
      >
        {format(tl.graceBody, { readOnlyDate: formatLicenceDate(notice.readOnlyAt, language) })}
      </InfoBanner>
    );
  }

  const title =
    notice.daysLeft === 0
      ? tl.expiresTodayTitle
      : notice.daysLeft === 1
        ? tl.expiresTomorrowTitle
        : format(tl.expiresInDaysTitle, { count: notice.daysLeft });
  return (
    <InfoBanner variant="warning" title={title} dismissible onDismiss={onDismiss} data-testid="install-licence-notice">
      {tl.expiringBody}
    </InfoBanner>
  );
}
