import { FloatingNoticeStack } from '@weldsuite/ui/components/floating-notice-stack';
import { InstallLicenceNotice } from '@/components/licence/install-licence-notice';
import { ManagedWorkspaceBanner } from '@/components/partner/managed-workspace-banner';
import { PaymentMethodNeededNotice } from '@/components/billing/payment-method-needed-banner';
import { useI18n } from '@/lib/i18n/provider';

/**
 * The app-wide notices, floating at the bottom of every screen in one stack so
 * two of them at once never overlap:
 *  - the install's licence (expiring, grace period, read-only);
 *  - the read-only / past-due notice of a partner-managed workspace;
 *  - Mollie: a paid plan with no payment method to renew on (workspaces that
 *    moved from Global), for billing managers.
 */
export function AppNoticeStack() {
  const { t } = useI18n();
  return (
    <FloatingNoticeStack label={t.platformShell.installLicence.noticesLabel}>
      <InstallLicenceNotice />
      <ManagedWorkspaceBanner />
      <PaymentMethodNeededNotice />
    </FloatingNoticeStack>
  );
}
