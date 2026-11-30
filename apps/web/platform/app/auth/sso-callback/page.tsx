import { HostedSignInCallback } from '@/components/auth/identity-provider-screens';

/** `/auth/sso-callback`: finish the provider's redirect, then continue where sign-in started. */
export default function SSOCallbackPage() {
  return <HostedSignInCallback />;
}
