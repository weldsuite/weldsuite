import { ManagedByIdentityProvider } from '@/components/auth/identity-provider-screens';
import { DeleteAccountSection } from './delete-account-section';

/**
 * Account security (password, two-factor, passkeys, sessions) belongs to the
 * identity provider: say so and link to its account page.
 *
 * Deleting the WeldSuite account is self-service here (`/api/account`, which
 * deletes the user at the identity provider too). This page is the web
 * deletion resource the mobile apps' Delete account button opens, as the App
 * Store and Google Play require, and the one the help guide describes.
 */
export default function SecuritySettingsPage() {
  return (
    <div className="space-y-8">
      <ManagedByIdentityProvider layout="section" />
      <DeleteAccountSection />
    </div>
  );
}
