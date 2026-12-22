import { render } from '@testing-library/react'
import { bookingPortal } from '@weldsuite/i18n/locales/en/booking-portal'
import type { ReactElement, ReactNode } from 'react'
import { PortalProvider } from '@/components/portal-context'
import type { PageData } from '@/lib/page-data'

/** The English dictionary, as the page gets it. */
export const t = bookingPortal

export function pageData(overrides: Partial<PageData> = {}): PageData {
  return { locale: 'en', strings: t, publicOrigin: 'https://book.example.org', appOrigin: 'https://app.example.org', ...overrides }
}

/** Renders a component of the portal the way the page does: inside its provider, in English. */
export function renderInPortal(ui: ReactElement, overrides: Partial<PageData> = {}) {
  const data = pageData(overrides)
  function Wrapper({ children }: Readonly<{ children: ReactNode }>) {
    return <PortalProvider data={data}>{children}</PortalProvider>
  }
  return render(ui, { wrapper: Wrapper })
}
