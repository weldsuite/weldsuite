import { useCallback, useRef, useState } from 'react';
import { keepDictionary, loadDictionary, loadedDictionary, type Dictionary, type Locale } from '@/lib/i18n';

interface Shown {
  locale: Locale;
  t: Dictionary;
}

export interface LanguageState extends Shown {
  /** A language that was chosen but whose text is still loading; the page keeps the current text until it arrives. */
  pendingLocale: Locale | null;
  /** Switches to a language, loading its text first when needed. */
  choose: (locale: Locale) => void;
}

/**
 * The page's language. It starts with the language the server rendered (its
 * dictionary came with the page). A language that is not loaded yet is
 * fetched first, so the page never shows an empty or half-switched text. When
 * the fetch fails, the page stays in its language.
 */
export function useLanguage(initialLocale: Locale, initialT: Dictionary): LanguageState {
  const [shown, setShown] = useState<Shown>(() => {
    keepDictionary(initialLocale, initialT);
    return { locale: initialLocale, t: initialT };
  });
  const [pendingLocale, setPendingLocale] = useState<Locale | null>(null);
  // The latest choice: an earlier one that loads later must not win.
  const latest = useRef<Locale>(initialLocale);

  const choose = useCallback((locale: Locale) => {
    latest.current = locale;
    const ready = loadedDictionary(locale);
    if (ready) {
      setPendingLocale(null);
      setShown({ locale, t: ready });
      return;
    }
    setPendingLocale(locale);
    loadDictionary(locale).then(
      (t) => {
        if (latest.current !== locale) return;
        setPendingLocale(null);
        setShown({ locale, t });
      },
      () => {
        if (latest.current === locale) setPendingLocale(null);
      },
    );
  }, []);

  return { ...shown, pendingLocale, choose };
}
