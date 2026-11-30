import { getDesktop } from './desktop';
import { getLocale, getTranslations } from '@/lib/i18n';
import { BrowserSignInError, type BrowserSignIn } from '@/lib/auth/oidc/browser-sign-in';
import type { OidcSignInPageText } from '../types/weldsuite-desktop';

/** The page the browser shows once it is back from the provider, in the platform's language. */
function callbackPageText(): OidcSignInPageText {
  const copy = getTranslations('common').auth.desktop.browser.callback;
  return {
    lang: getLocale(),
    successTitle: copy.successTitle,
    successBody: copy.successBody,
    failureTitle: copy.failureTitle,
    failureBody: copy.failureBody,
  };
}

/**
 * The desktop shell's sign-in through the system browser (OIDC,
 * RFC 8252; `lib/auth/oidc/browser-sign-in.ts`). Null outside the shell and
 * in shells older than 0.3.0, which have no loopback listener: those keep
 * signing in inside their own window.
 */
export function desktopBrowserSignIn(): BrowserSignIn | null {
  const desktop = getDesktop();
  const bridge = desktop?.oidcSignIn;
  if (
    !desktop ||
    typeof bridge?.start !== 'function' ||
    typeof bridge.authorize !== 'function' ||
    typeof bridge.cancel !== 'function'
  ) {
    return null;
  }
  return {
    start: () => bridge.start(),
    authorize: async (id, url) => {
      const outcome = await bridge.authorize({ id, url, page: callbackPageText() });
      switch (outcome.status) {
        case 'callback':
          return outcome.callbackUrl;
        case 'cancelled':
        case 'timeout':
          throw new BrowserSignInError(outcome.status);
        default:
          throw new BrowserSignInError('failed');
      }
    },
    cancel: async (id) => {
      await bridge.cancel(id);
    },
    openExternal: async (url) => {
      await desktop.openExternal(url);
    },
  };
}
