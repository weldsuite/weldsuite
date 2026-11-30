import { useEffect } from 'react';
import { useWeldbooksFormat } from './use-weldbooks-format';
import { useI18n } from '@/lib/i18n/provider';
import { useUserPreferences } from '@/hooks/queries/use-settings-queries';
import { emitWorkspaceFormat, setWorkspaceFormat } from './workspace-format';

/**
 * Publishes the workspace's money and date locale for the plain formatting
 * helpers (see `workspace-format`). Mount it once, at the workspace level.
 * Components that format subscribe with `useWorkspaceFormat()`; nothing remounts.
 */
export function useSyncWorkspaceFormat(): void {
  const { entityLocale, dateLocale } = useWeldbooksFormat();
  const { language } = useI18n();
  const { data: preferences } = useUserPreferences();
  const dateFormat = preferences?.dateFormat ?? null;
  // An entity without a locale: the UI language, like WeldBooks' dates, not the browser's.
  const moneyLocale = entityLocale || language;

  // Set while rendering, before the children read it; assigning the same values again is harmless.
  setWorkspaceFormat({ moneyLocale, dateLocale, dateFormat });

  // Subscribers hear about a change after this render is committed.
  useEffect(() => {
    emitWorkspaceFormat();
  });
}

/** Renders nothing; keeps the published format current. */
export function WorkspaceFormatSync(): null {
  useSyncWorkspaceFormat();
  return null;
}
