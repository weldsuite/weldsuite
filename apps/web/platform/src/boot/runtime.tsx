/**
 * Boot: `/config.json` first, then the app. The app reads API origins and keys
 * at module load, so `../app` is imported only once the runtime config has
 * settled. When the document is missing or invalid, the build-time `VITE_*`
 * values apply (`lib/runtime-config.ts`) and nobody can sign in.
 */
import { getLocale } from '@weldsuite/i18n';
import { loadLocale } from '@weldsuite/i18n/locales';
import { setAuthImplementation } from '@/lib/auth';
import { log } from '@/lib/logger';
import { loadRuntimeConfig, type RuntimeConfig } from '@/lib/runtime-config';
import { isSignUpRedirect, redirectToSignUp } from './sign-up-redirect';

/**
 * Pick the identity provider from the runtime config's `auth` block
 * (SEC-012): OIDC, whose client is a separate chunk. Without a usable block
 * the facade stays signed out (`lib/auth`).
 */
export async function selectIdentityProvider(config: RuntimeConfig | null): Promise<void> {
  const auth = config?.auth;
  if (auth?.provider !== 'oidc') {
    log.error('/config.json names no OIDC provider (auth); nobody can sign in');
    return;
  }
  // The desktop shell (0.3.0 and later) signs in through the system browser
  // with the desktop app's own client (RFC 8252 loopback, apps/desktop/docs/
  // auth-handoff.md). Older shells, or a deployment without that client,
  // sign in inside the window with the web client, as before.
  const { desktopBrowserSignIn } = await import('@/lib/desktop-auth');
  const browserSignIn = auth.desktopClientId ? desktopBrowserSignIn() : null;
  const clientId = browserSignIn ? auth.desktopClientId : auth.clientId;
  if (!clientId) {
    log.error('/config.json names an OIDC provider without a clientId (OIDC_WEB_CLIENT_ID); nobody can sign in');
    return;
  }
  const { createOidcAuth } = await import('@/lib/auth/oidc');
  setAuthImplementation(
    browserSignIn ? createOidcAuth({ ...auth, clientId }, { browserSignIn }) : createOidcAuth({ ...auth, clientId }),
  );
  // WeldID in membership mode (no workspace claim): tag every API request
  // with the active workspace instead. Never loaded on claim-mode OIDC
  // (Zitadel).
  if (auth.workspaceSource === 'header') {
    const { installWorkspaceHeader } = await import('@/lib/api/workspace-header');
    installWorkspaceHeader();
  }
}

/**
 * The stored language's bundle. The date-fns locales that load with a language
 * register themselves in `lib/i18n/date-locale` (`registerLocaleDependency`),
 * and `loadLocale` waits only for what is registered when it runs, so that
 * module comes first: imported later (with the app), a German user would have
 * a cached German bundle and English month names. It has no runtime-config
 * reads, so it is safe before `/config.json` settles.
 */
async function loadStoredLocale(): Promise<void> {
  await import('@/lib/i18n/date-locale').catch(() => undefined);
  await loadLocale(getLocale()).catch(() => undefined);
}

/**
 * Runtime config and the locale's bundle, then the app. Non-English bundles
 * are lazy chunks and many screens read translations synchronously
 * (`getTranslations()`), which never re-renders when a bundle lands later, so
 * the app renders once the stored locale's bundle is in. A failed load falls
 * back to English.
 *
 * A visitor to `/auth/register` on their way to the provider's sign-up form
 * leaves without the app (`./sign-up-redirect`).
 */
export async function startApp(): Promise<void> {
  const provider = loadRuntimeConfig().then(selectIdentityProvider);
  if (isSignUpRedirect(window.location)) {
    await provider;
    if (await redirectToSignUp()) return;
  }
  await Promise.all([provider, loadStoredLocale()]);
  const { renderApp } = await import('../app');
  renderApp();
}
