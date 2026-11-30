import { ManagedByIdentityProvider } from '@/components/auth/identity-provider-screens';

/**
 * Account security (password, two-factor, passkeys, sessions) belongs to the
 * identity provider: say so and link to its account page.
 *
 * `DeleteAccountSection` (self-service deletion through `/api/account`) is
 * not shown here: it was a Global screen, and on EU deleting an account goes
 * through the identity provider.
 */
export default function SecuritySettingsPage() {
  return <ManagedByIdentityProvider />;
}
