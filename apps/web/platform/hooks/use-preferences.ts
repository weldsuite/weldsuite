
import { useCallback, useSyncExternalStore } from 'react';
import type { Language } from '@/lib/i18n/locales';

// =============================================================================
// Types
// =============================================================================

/** The UI language: the languages `@weldsuite/i18n` ships, so a new one needs no change here. */
export type Locale = Language;
type Currency = 'USD' | 'EUR' | 'GBP' | 'CAD' | 'AUD';

// =============================================================================
// Cookie helpers
// =============================================================================

const ONE_YEAR = 365 * 24 * 60 * 60;

function getCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  const match = new RegExp(`(?:^|; )${name}=([^;]*)`).exec(document.cookie);
  return match ? decodeURIComponent(match[1]) : undefined;
}

function setCookie(name: string, value: string) {
  if (typeof document === 'undefined') return;
  document.cookie = `${name}=${encodeURIComponent(value)};path=/;max-age=${ONE_YEAR};samesite=lax`;
}

// =============================================================================
// External store subscriptions for SSR-safe reactivity
// =============================================================================

let _localeSnapshot: Locale = 'en';
const _currencySnapshot: Currency = 'USD';
const localeListeners = new Set<() => void>();
const _currencyListeners = new Set<() => void>();

function subscribeLocale(cb: () => void) {
  localeListeners.add(cb);
  return () => { localeListeners.delete(cb); };
}
function getLocaleSnapshot(): Locale {
  if (typeof document !== 'undefined') {
    _localeSnapshot = (getCookie('locale') as Locale) || 'en';
  }
  return _localeSnapshot;
}
function getLocaleServerSnapshot(): Locale {
  return 'en';
}
// =============================================================================
// Hooks
// =============================================================================

/**
 * Client-side locale preference backed by a cookie.
 * Replaces the server action `setLanguage` / `getLanguage`.
 */
export function useLocale() {
  const locale = useSyncExternalStore(subscribeLocale, getLocaleSnapshot, getLocaleServerSnapshot);

  const setLocale = useCallback((newLocale: Locale) => {
    setCookie('locale', newLocale);
    _localeSnapshot = newLocale;
    localeListeners.forEach((cb) => cb());
    // Reload so server components pick up the new cookie
    window.location.reload();
  }, []);

  return { locale, setLocale };
}