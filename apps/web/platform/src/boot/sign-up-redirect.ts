/**
 * `/auth/register` without the app. The page only sends the visitor on to the
 * identity provider's sign-up form (`HostedSignInRedirect`), so it doesn't
 * wait for the whole app to download first: this is that redirect, made as
 * soon as the provider is known.
 */
import { redirectToSignIn, usesBrowserSignIn, usesHostedSignIn } from '@/lib/auth';
import { returnPath } from '@/lib/auth/return-path';
import { log } from '@/lib/logger';
import { publicEnv } from '@/lib/runtime-config';

const REGISTER_PATH = /^\/auth\/register\/?$/;

/** Whether this page is only the way to the provider: not the provider's request coming back to our own form. */
export function isSignUpRedirect(location: Pick<Location, 'pathname' | 'search'>): boolean {
  return REGISTER_PATH.test(location.pathname) && !new URLSearchParams(location.search).get('authRequest');
}

/** The analytics the app starts on every page: the campaign that brought the visitor, and the page view. */
async function startAnalytics(): Promise<void> {
  const [{ initMixpanel }, { startWeldPanel }] = await Promise.all([
    import('@/lib/analytics'),
    import('@/lib/weldpanel'),
  ]);
  initMixpanel(publicEnv('VITE_MIXPANEL_TOKEN') ?? '', import.meta.env.DEV);
  startWeldPanel(() => '/auth/register/$');
}

/**
 * Off to the provider's sign-up form. False when the app has to show the page
 * itself: without a provider, in the desktop shell (a button opens the system
 * browser), or when the provider can't be reached.
 */
export async function redirectToSignUp(): Promise<boolean> {
  if (!usesHostedSignIn() || usesBrowserSignIn()) return false;
  void startAnalytics().catch(() => undefined);
  try {
    await redirectToSignIn({ intent: 'sign-up', returnTo: returnPath() });
    return true;
  } catch (error) {
    log.error('Could not go straight to the sign-up form', { error: String(error) });
    return false;
  }
}
