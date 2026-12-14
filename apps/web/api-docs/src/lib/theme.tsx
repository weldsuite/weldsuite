import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'

export type Theme = 'light' | 'dark' | 'system'

// next-themes' key on the Next.js site: a reader's choice there still applies.
// The same as the help site's (apps/web/docs/src/lib/theme.tsx), plus
// `resolvedTheme` for the header's light/dark toggle.
const STORAGE_KEY = 'theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

/**
 * Runs in <head> before the page paints (the root route's head scripts), so
 * a dark page never flashes light. Keep it in step with `applyTheme`.
 */
export const themeScript = `(function(){try{var t=localStorage.getItem('${STORAGE_KEY}');var d=t==='dark'||(t!=='light'&&window.matchMedia('${DARK_QUERY}').matches);var e=document.documentElement;e.classList.toggle('dark',d);e.style.colorScheme=d?'dark':'light'}catch(_){}})()`

export function isTheme(value: unknown): value is Theme {
  return value === 'light' || value === 'dark' || value === 'system'
}

function storedTheme(): Theme {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY)
    return isTheme(value) ? value : 'system'
  } catch {
    return 'system'
  }
}

/** Sets the theme on <html>, without transitions while the colours change. */
function applyTheme(theme: Theme) {
  const dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia(DARK_QUERY).matches)
  const pause = document.createElement('style')
  pause.textContent = '*,*::before,*::after{transition:none!important}'
  document.head.append(pause)
  const root = document.documentElement
  root.classList.toggle('dark', dark)
  root.style.colorScheme = dark ? 'dark' : 'light'
  // Reading a computed value applies the new colours now, so transitions can
  // come back right after (a timer, not a frame: frames wait while a tab is
  // in the background).
  window.getComputedStyle(document.body).getPropertyValue('opacity')
  window.setTimeout(() => pause.remove(), 1)
}

type ThemeContextValue = {
  theme: Theme
  /** What the page shows: the choice, or the system's when that's the choice. Light on the server. */
  resolvedTheme: 'light' | 'dark'
  setTheme: (theme: Theme) => void
}

function subscribeToSystem(onChange: () => void) {
  const query = window.matchMedia(DARK_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

const systemIsDark = () => window.matchMedia(DARK_QUERY).matches
const serverIsDark = () => false

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function ThemeProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  // The server has no stored choice: what it renders doesn't depend on it
  // (ThemeSelector waits for the browser), and <html> is set by themeScript.
  const [theme, setTheme] = useState<Theme>(() =>
    typeof window === 'undefined' ? 'system' : storedTheme(),
  )

  const chooseTheme = useCallback((next: Theme) => {
    setTheme(next)
    try {
      // System is the default: nothing stored, so a later default applies too.
      if (next === 'system') window.localStorage.removeItem(STORAGE_KEY)
      else window.localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Private mode: the choice lasts for this page only.
    }
    applyTheme(next)
  }, [])

  // Following the system: a change there changes the page.
  useEffect(() => {
    if (theme !== 'system') return
    const query = window.matchMedia(DARK_QUERY)
    const onChange = () => applyTheme('system')
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [theme])

  // A choice made in another tab.
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key !== STORAGE_KEY) return
      const next = isTheme(event.newValue) ? event.newValue : 'system'
      setTheme(next)
      applyTheme(next)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const systemDark = useSyncExternalStore(subscribeToSystem, systemIsDark, serverIsDark)
  const resolvedTheme =
    theme === 'dark' || (theme === 'system' && systemDark) ? 'dark' : 'light'

  const value = useMemo(
    () => ({ theme, resolvedTheme, setTheme: chooseTheme }),
    [theme, resolvedTheme, chooseTheme],
  ) satisfies ThemeContextValue
  return <ThemeContext value={value}>{children}</ThemeContext>
}

export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext)
  if (!value) {
    throw new Error('useTheme needs a ThemeProvider')
  }
  return value
}
