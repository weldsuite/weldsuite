import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { DEFAULT_UI_LABELS, UiLabelsProvider, type UiLabels } from '@weldsuite/ui/providers/ui-labels-provider'
import { DEFAULT_MEET_LABELS, MeetLabelsProvider, type MeetLabels } from '@weldsuite/weldmeet-ui/providers/meet-labels'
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

/**
 * The page's language and text, handed to the portal's own components
 * (`usePortal`) and to the shared ones: @weldsuite/weldmeet-ui reads the
 * meeting room's text from `MeetLabelsProvider`, @weldsuite/ui its buttons'
 * and loaders' from `UiLabelsProvider`. Both come from the dictionary's
 * `room` and `ui`, the same WeldMeet, WeldChat and common strings the
 * platform shows in a call. The meeting list's groups, which no guest sees,
 * stay English.
 */
export function PortalProvider({ data, children }: Readonly<{ data: PageData; children: ReactNode }>) {
  const { locale, strings, publicOrigin, appOrigin } = data
  const intl = intlLocale(locale)
  const value = useMemo<PortalContextValue>(
    () => ({ locale, intl, t: strings, fill, publicOrigin, appOrigin }),
    [locale, intl, strings, publicOrigin, appOrigin],
  )
  const meetLabels = useMemo<MeetLabels>(() => ({ ...DEFAULT_MEET_LABELS, ...strings.room }), [strings])
  const uiLabels = useMemo<UiLabels>(() => ({ ...DEFAULT_UI_LABELS, ...strings.ui, locale: intl }), [strings, intl])
  return (
    <PortalContext.Provider value={value}>
      <UiLabelsProvider labels={uiLabels}>
        <MeetLabelsProvider labels={meetLabels} locale={intl}>
          {children}
        </MeetLabelsProvider>
      </UiLabelsProvider>
    </PortalContext.Provider>
  )
}

export function usePortal(): PortalContextValue {
  const value = useContext(PortalContext)
  if (!value) throw new Error('PortalProvider is missing')
  return value
}
