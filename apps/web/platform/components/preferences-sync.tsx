import { useEffect, useRef } from 'react';
import { useUserPreferences, useWorkspaceSettings } from '@/hooks/queries/use-settings-queries';
import { useTheme } from '@/hooks/use-theme';
import { useI18n } from '@/lib/i18n/provider';
import { setClockPreference } from '@/lib/i18n/clock';
import { interfaceLanguages, type Language } from '@/lib/i18n/locales';

/**
 * Syncs user preferences from the API to local state on app startup.
 * Resolution chain for language: user preference → workspace default → cookie/browser detection.
 * Renders nothing; runs once after the first successful fetch.
 */
export function PreferencesSync() {
  const { data: preferences } = useUserPreferences();
  const { data: workspaceSettings } = useWorkspaceSettings();
  const { setTheme } = useTheme();
  const { language, setLanguage } = useI18n();
  const hasSynced = useRef(false);

  // Also after a change in Settings: times follow it at once.
  useEffect(() => {
    if (preferences) setClockPreference(preferences.timeFormat);
  }, [preferences]);

  useEffect(() => {
    if (!preferences || hasSynced.current) return;
    hasSynced.current = true;

    // Sync theme
    if (preferences.theme) {
      const currentTheme = localStorage.getItem('theme');
      if (currentTheme !== preferences.theme) {
        setTheme(preferences.theme);
      }
    }

    // Sync font size
    if (preferences.fontSize) {
      const currentFontSize = localStorage.getItem('fontSize');
      if (currentFontSize !== String(preferences.fontSize)) {
        localStorage.setItem('fontSize', String(preferences.fontSize));
        document.documentElement.style.fontSize = `${preferences.fontSize}px`;
      }
    }

    // Sync language: user preference → workspace default → keep current
    const userLang = preferences.language;
    const workspaceLang = workspaceSettings?.data?.language;

    let resolvedLang: Language | null = null;
    if (userLang && (interfaceLanguages as string[]).includes(userLang)) {
      resolvedLang = userLang as Language;
    } else if (workspaceLang && (interfaceLanguages as string[]).includes(workspaceLang)) {
      resolvedLang = workspaceLang as Language;
    }

    if (resolvedLang && language !== resolvedLang) {
      setLanguage(resolvedLang);
    }
  }, [preferences, workspaceSettings, language, setLanguage, setTheme]);

  return null;
}
