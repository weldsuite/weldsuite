import { createContext, useCallback, useContext, useMemo, useState, useEffect, type ReactNode } from 'react';
import type { TranslationsType } from './types';
import {
  defaultLanguage,
  getLoadedTranslations,
  isLocaleLoaded,
  interfaceLanguages,
  loadLocale,
  resolveLanguage,
  type Language,
} from './locales';
import type { LocaleAdapter } from './adapter';
import { cookieAdapter } from './adapters/cookie';
import { plural as pluralImpl, type PluralForms } from './plural';

interface I18nContextType {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: TranslationsType;
  /**
   * Locale-aware plural form picker. Substitutes `{count}` in the chosen form.
   * @example pluralize(items.length, { one: '{count} item', other: '{count} items' })
   */
  plural: (count: number, forms: PluralForms) => string;
  /**
   * Substitute `{name}` placeholders in a translation string with values.
   * For React-children interpolation use the `<Trans>` component instead.
   */
  format: (template: string, values: Record<string, unknown>) => string;
}

const I18nContext = createContext<I18nContextType | undefined>(undefined);

interface I18nProviderProps {
  children: ReactNode;
  /**
   * Locale resolved by the caller before mount (e.g. read from a request
   * header on the server, or from AsyncStorage at app startup on mobile).
   * Takes precedence over the adapter's `read()` and browser detection.
   */
  initialLanguage?: Language;
  /**
   * Source/sink for locale persistence and cross-context updates.
   * Defaults to the web cookie adapter, which preserves the platform's
   * existing behavior.
   */
  adapter?: LocaleAdapter;
}

function detectBrowserLanguage(): Language | undefined {
  if (typeof navigator === 'undefined') return undefined;
  // The first of the browser's preferred languages WeldSuite has, in the
  // browser's own order (`nb-NO` finds Norwegian, `sr-Latn-RS` Serbian).
  const preferred = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const tag of preferred) {
    const match = resolveLanguage(tag, { stableOnly: true, regional: true });
    if (match) return match;
  }
  return undefined;
}

export function I18nProvider({
  children,
  initialLanguage,
  adapter = cookieAdapter,
}: Readonly<I18nProviderProps>) {
  const [language, setLanguage] = useState<Language>(() => {
    return initialLanguage ?? adapter.read?.() ?? defaultLanguage;
  });

  // Re-render trigger so consumers see fresh translations once a lazy
  // locale has finished loading. The actual translations live in the
  // module-level cache inside `./locales`.
  const [, setLocaleVersion] = useState(0);

  // The bundle this render serves. English until a lazy locale has loaded.
  const translations = getLoadedTranslations(language);

  // Lazy-load the active locale's bundle if it isn't already in memory.
  useEffect(() => {
    if (isLocaleLoaded(language)) {
      // The bundle may have landed (another caller's `loadLocale`) between the
      // render that picked `translations` and this effect. Without a bump that
      // render would keep serving the English fallback for the whole session.
      if (getLoadedTranslations(language) !== translations) setLocaleVersion((v) => v + 1);
      return;
    }
    let cancelled = false;
    loadLocale(language).then(
      () => {
        if (!cancelled) setLocaleVersion((v) => v + 1);
      },
      (err) => {
        // The bundle failed to load (offline, stale chunk): keep rendering
        // with the fallback strings rather than leaving a rejection unhandled.
        console.warn(`[i18n] Failed to load locale "${language}":`, err);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [language, translations]);

  // Post-mount: fall back to browser detection when no caller-supplied
  // language and no stored preference matched. Also wire up subscribe()
  // so cross-tab / OS-level changes propagate.
  useEffect(() => {
    if (initialLanguage) return;
    if (adapter.read?.()) return;
    const detected = detectBrowserLanguage();
    if (detected) {
      setLanguage(detected);
      adapter.write(detected);
    }
  }, [adapter, initialLanguage]);

  useEffect(() => {
    return adapter.subscribe?.(next => {
      if ((interfaceLanguages as readonly string[]).includes(next)) {
        setLanguage(next);
      }
    });
  }, [adapter]);

  const changeLanguage = useCallback(
    (lang: Language) => {
      setLanguage(lang);
      adapter.write(lang);
    },
    [adapter],
  );

  // `translations` changes identity once a lazily loaded bundle lands, so the
  // memo hands consumers the fresh object.
  const value = useMemo<I18nContextType>(
    () => ({
      language,
      setLanguage: changeLanguage,
      t: translations as TranslationsType,
      plural: (count, forms) => pluralImpl(count, forms, language),
      format: interpolate,
    }),
    [language, changeLanguage, translations],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const context = useContext(I18nContext);
  if (context === undefined) {
    throw new Error('useI18n must be used within an I18nProvider');
  }
  return context;
}

export function interpolate(str: string, values: Record<string, unknown>): string {
  return str.replace(/{(\w+)}/g, (match, key: string) => {
    const value = values[key];
    if (value === undefined) return match;
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
      return String(value);
    }
    return JSON.stringify(value);
  });
}
