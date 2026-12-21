import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { fill, intlLocale, type Locale, type PortalStrings } from '@/lib/i18n'
import type { PageData } from '@/lib/page-data'

interface PortalContextValue {
  locale: Locale
  /** The Intl locale dates and numbers are written in. */
  intl: string
  t: PortalStrings
  /** `{name}` placeholders filled. */
  fill: typeof fill
  publicOrigin: string
  appOrigin: string | null
}

const PortalContext = createContext<PortalContextValue | null>(null)

/** The page's language and text, handed to the portal's own components (`usePortal`). */
export function PortalProvider({ data, children }: Readonly<{ data: PageData; children: ReactNode }>) {
  const { locale, strings, publicOrigin, appOrigin } = data
  const intl = intlLocale(locale)
  const value = useMemo<PortalContextValue>(
    () => ({ locale, intl, t: strings, fill, publicOrigin, appOrigin }),
    [locale, intl, strings, publicOrigin, appOrigin],
  )
  return <PortalContext.Provider value={value}>{children}</PortalContext.Provider>
}

export function usePortal(): PortalContextValue {
  const value = useContext(PortalContext)
  if (!value) throw new Error('PortalProvider is missing')
  return value
}
