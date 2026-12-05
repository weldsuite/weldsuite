import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { DEFAULT_MEET_LABELS, DEFAULT_MEET_LOCALE, type MeetLabels } from '../labels/meet-labels';

export {
  DEFAULT_MEET_LABELS,
  DEFAULT_MEET_LOCALE,
  formatMeetNumber,
  pluralLabel,
  withLabelOverrides,
  type MeetLabels,
  type MeetPluralForms,
} from '../labels/meet-labels';

interface MeetLabelsContextValue {
  labels: MeetLabels;
  locale: string;
}

const MeetLabelsContext = createContext<MeetLabelsContextValue>({
  labels: DEFAULT_MEET_LABELS,
  locale: DEFAULT_MEET_LOCALE,
});

/**
 * Hands the meeting components their text and the Intl locale for dates,
 * numbers and plurals. The package has no i18n of its own, so a host app
 * passes its translations once at the root; without a provider the English
 * defaults and `en-US` apply. A component that also takes the same text as a
 * prop (`leaveLabels`, `headerLabels`, `PreviewView`'s `labels`, …) prefers
 * the prop.
 */
export function MeetLabelsProvider({
  labels,
  locale = DEFAULT_MEET_LOCALE,
  children,
}: Readonly<{ labels: MeetLabels; locale?: string; children: ReactNode }>) {
  const value = useMemo(() => ({ labels, locale }), [labels, locale]);
  return <MeetLabelsContext.Provider value={value}>{children}</MeetLabelsContext.Provider>;
}

/** The meeting UI's text (English defaults outside a `MeetLabelsProvider`). */
export function useMeetLabels(): MeetLabels {
  return useContext(MeetLabelsContext).labels;
}

/** The Intl locale (BCP 47) the meeting UI formats dates, numbers and plurals in. */
export function useMeetLocale(): string {
  return useContext(MeetLabelsContext).locale;
}
