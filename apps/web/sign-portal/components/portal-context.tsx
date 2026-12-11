import { createContext, useContext } from 'react';
import { english, type Dictionary, type Locale } from '@/lib/i18n';

interface PortalContextValue {
  /** The language of `t`: what the page reads in, and formats dates, numbers and plurals for. */
  locale: Locale;
  t: Dictionary;
  /** A language the signer chose whose text is still loading; the language switch shows it already. */
  pendingLocale: Locale | null;
  /** Validated hex brand colour, or null for the default theme. */
  brandColor: string | null;
  /** Text colour that is readable on `brandColor`. */
  brandForeground: string | null;
}

const PortalContext = createContext<PortalContextValue>({
  locale: 'en',
  t: english,
  pendingLocale: null,
  brandColor: null,
  brandForeground: null,
});

export const PortalProvider = PortalContext.Provider;

export function usePortal(): PortalContextValue {
  return useContext(PortalContext);
}
