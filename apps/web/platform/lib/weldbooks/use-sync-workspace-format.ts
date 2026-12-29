import { useEffect } from 'react';
import { localeConfig } from '@weldsuite/i18n/locales';
import { useWeldbooksFormat } from './use-weldbooks-format';
import { useI18n } from '@/lib/i18n/provider';
import { useUserPreferences } from '@/hooks/queries/use-settings-queries';
import { emitWorkspaceFormat, setWorkspaceFormat, type WorkspaceFormat } from './workspace-format';

/**
 * The BCP 47 locale the UI language formats with. The language code itself when
 * `Intl` knows it; otherwise the tag `@weldsuite/i18n` formats it as (Latin has
 * no ICU data and formats like Italian).
 */
function formatLocaleOf(language: string): string {
  try {
    if (Intl.NumberFormat.supportedLocalesOf([language]).length > 0) return language;
  } catch {
    // an invalid tag falls through to the configured one
  }
  return localeConfig[language as keyof typeof localeConfig]?.intlLocale ?? language;
}

/** Publishes `format` for the plain helpers and tells subscribers after the commit. */
function usePublishWorkspaceFormat(format: WorkspaceFormat): void {
  // Set while rendering, before the children read it; assigning the same values again is harmless.
  setWorkspaceFormat(format);

  // Subscribers hear about a change after this render is committed.
  useEffect(() => {
    emitWorkspaceFormat();
  });
}

/**
 * Publishes the workspace's money and date locale for the plain formatting
 * helpers (see `workspace-format`), from the selected legal entity. Mount it
 * once, at the workspace level, and only where WeldBooks is installed: it reads
 * the accounting entities, which a workspace without WeldBooks (or whose
 * licence leaves it out) answers with an error. Components that format
 * subscribe with `useWorkspaceFormat()`; nothing remounts.
 */
export function useSyncWorkspaceFormat(): void {
  const { entityLocale, dateLocale } = useWeldbooksFormat();
  const { language } = useI18n();
  const { data: preferences } = useUserPreferences();
  // An entity without a locale: the UI language, like WeldBooks' dates, not the browser's.
  usePublishWorkspaceFormat({
    moneyLocale: entityLocale || formatLocaleOf(language),
    dateLocale,
    dateFormat: preferences?.dateFormat ?? null,
    timeFormat: preferences?.timeFormat ?? null,
  });
}

/** Without WeldBooks there is no legal entity: amounts and dates follow the UI language. */
export function useSyncLanguageFormat(): void {
  const { language } = useI18n();
  const { data: preferences } = useUserPreferences();
  usePublishWorkspaceFormat({
    moneyLocale: formatLocaleOf(language),
    dateLocale: formatLocaleOf(language),
    dateFormat: preferences?.dateFormat ?? null,
    timeFormat: preferences?.timeFormat ?? null,
  });
}

/** Renders nothing; keeps the published format current from the legal entity. */
export function WorkspaceFormatSync(): null {
  useSyncWorkspaceFormat();
  return null;
}

/** Renders nothing; keeps the published format on the UI language. */
export function LanguageFormatSync(): null {
  useSyncLanguageFormat();
  return null;
}
