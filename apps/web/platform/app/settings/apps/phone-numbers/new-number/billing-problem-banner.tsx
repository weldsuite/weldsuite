import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { getTranslations } from '@/lib/i18n';
import { Link } from '@/lib/router';
import type { NumberBillingProblem } from '@/lib/telephony/number-billing';

interface BillingProblemBannerProps {
  problem: NumberBillingProblem;
  /** The person may see to the bill (billing:manage); anyone else is told who can. */
  canManageBilling: boolean;
}

/**
 * Why the plan can't pay for a number yet, with the billing page to sort it
 * out on. That opens in a new tab: what was filled in here stays, and the
 * number can be ordered once the bill is seen to.
 */
export function BillingProblemBanner({ problem, canManageBilling }: Readonly<BillingProblemBannerProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.billing;
  return (
    <InfoBanner
      variant="warning"
      title={t[`${problem}Title`]}
      action={
        canManageBilling ? (
          <Button asChild size="sm" variant="outline">
            <Link href="/settings/billing" target="_blank" rel="noopener">
              {t.openBilling}{' '}
              <span className="sr-only">{t.opensInNewTab}</span>
            </Link>
          </Button>
        ) : undefined
      }
    >
      {t[problem]}
      {canManageBilling ? null : ` ${t.askAdmin}`}
    </InfoBanner>
  );
}
