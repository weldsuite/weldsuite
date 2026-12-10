import { useId, type ReactNode } from 'react';
import { Languages, Signature } from 'lucide-react';
import { cn } from '@weldsuite/ui/lib/utils';
import { safeLogoUrl } from '@/lib/brand';
import { isLocale, languageName, LOCALES, type Locale } from '@/lib/i18n';
import { usePortal } from './portal-context';

interface PortalFrameProps {
  brand: { name: string; logoUrl: string | null } | null;
  onLocaleChange: (locale: Locale) => void;
  /** Extra controls on the right of the header (the options menu while signing). */
  actions?: ReactNode;
  /** Leave room for the sticky action bar at the bottom. */
  hasBottomBar?: boolean;
  children: ReactNode;
}

/** Page chrome: workspace branding, language switch, a footer line. */
export function PortalFrame({ brand, onLocaleChange, actions, hasBottomBar, children }: Readonly<PortalFrameProps>) {
  const { t, locale, pendingLocale } = usePortal();
  const logo = safeLogoUrl(brand?.logoUrl);
  const languageId = useId();
  // The switch shows a chosen language at once; the text follows when it has loaded.
  const selected = pendingLocale ?? locale;
  return (
    <div className="flex min-h-dvh flex-col bg-muted/30">
      <header className="sticky top-0 z-30 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center gap-3 px-3 sm:px-4">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            {logo ? (
              <img src={logo} alt="" className="max-h-8 max-w-[7rem] shrink-0 object-contain" />
            ) : (
              <Signature className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            {brand ? <span className="truncate text-sm font-semibold">{brand.name}</span> : null}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <label htmlFor={languageId} className="flex size-6 items-center justify-center text-muted-foreground">
              <Languages className="size-4" aria-hidden="true" />
              <span className="sr-only">{t.language}</span>
            </label>
            {/* Forty languages: a native select, so phones show their own picker. Each name is in its own language. */}
            <select
              id={languageId}
              value={selected}
              lang={selected}
              onChange={(e) => {
                if (isLocale(e.target.value)) onLocaleChange(e.target.value);
              }}
              className="h-8 max-w-36 rounded-md border bg-background px-2 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            >
              {LOCALES.map((code) => (
                <option key={code} value={code} lang={code}>
                  {languageName(code)}
                </option>
              ))}
            </select>
          </div>
          {actions}
        </div>
      </header>
      <div className={cn('flex flex-1 flex-col', hasBottomBar && 'pb-32 sm:pb-24')}>{children}</div>
      <footer className={cn('px-4 py-4 text-center text-xs text-muted-foreground', hasBottomBar && 'pb-36 sm:pb-28')}>{t.poweredBy}</footer>
    </div>
  );
}
