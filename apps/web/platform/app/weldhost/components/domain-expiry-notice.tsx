import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { useI18n } from '@/lib/i18n/provider';
import { formatMediumDate } from '@/lib/i18n/date-locale';
import { isDomainExpired } from '../lib/domain-text';

/**
 * What the Settings tab of a domain says about its end date: that it has
 * expired (with Renew now, where that is offered), or that it will, because
 * auto-renewal is off. Nothing while auto-renewal keeps it.
 */
export function DomainExpiryNotice({
  domain,
  autoRenew,
  onRenew,
}: Readonly<{
  domain: { status?: string | null; expiresAt?: string | null };
  autoRenew: boolean;
  /** Left out for a domain that cannot be renewed here. */
  onRenew?: () => void;
}>) {
  const { t, language } = useI18n();
  const td = t.host.domainDetail;
  if (!domain.expiresAt) return null;
  const date = formatMediumDate(domain.expiresAt, language);

  if (isDomainExpired(domain)) {
    return (
      <InfoBanner
        variant="danger"
        title={td.expiredTitle}
        action={onRenew && <Button size="sm" onClick={onRenew}>{td.renewNow}</Button>}
      >
        {(onRenew ? td.expiredRenewDescription : td.expiredDescription).replace('{date}', date)}
      </InfoBanner>
    );
  }
  if (autoRenew) return null;
  return (
    <InfoBanner variant="warning" title={td.autoRenewalDisabledTitle}>
      {td.autoRenewalDisabledDescription.replace('{date}', date)}
    </InfoBanner>
  );
}
