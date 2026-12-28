import { ManagedByIdentityProvider } from '@/components/auth/identity-provider-screens';
import { useI18n } from '@/lib/i18n/provider';
import { DeleteAccountSection } from './delete-account-section';

/**
 * Account security (password, two-factor, passkeys, sessions) belongs to the
 * identity provider: say so and link to its account page.
 *
 * Deleting the WeldSuite account is self-service here (`/api/account`, which
 * deletes the user at the identity provider too). The mobile apps delete it
 * in the app with the same endpoint; this page is the web deletion resource
 * Google Play asks for, which the help guide links to.
 */
export default function SecuritySettingsPage() {
  const { t } = useI18n();
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.settings.menu.security}</h1>
        <p className="text-muted-foreground">{t.settings.security.description}</p>
      </div>
      <ManagedByIdentityProvider layout="section" />
      <DeleteAccountSection />
    </div>
  );
}
