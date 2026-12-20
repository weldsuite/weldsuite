import { useEffect, useSyncExternalStore } from 'react';
import { Flag, type FlagIcon } from '@weldsuite/ui/components/flag';
import { countryFlagLoaders } from '@/lib/i18n/country-flags';
import { cn } from '@/lib/utils';

/**
 * A country's flag, by ISO code (`NL`), drawn like the language pickers'
 * flags (`Flag` from `@weldsuite/ui`). Each flag loads on its own the first
 * time it is shown and is kept for the session, so a list of countries
 * fetches only the flags it shows.
 */

const loaded = new Map<string, FlagIcon>();
const requested = new Set<string>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The flag's SVG as an image, filling `Flag`'s frame as the React flags do. */
function imageFlag(svg: string): FlagIcon {
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  function SvgFlag({ className }: Readonly<{ className?: string }>) {
    return <img src={src} alt="" draggable={false} className={cn(className, 'object-cover')} />;
  }
  return SvgFlag;
}

function hasFlag(code: string): boolean {
  return Object.hasOwn(countryFlagLoaders, code);
}

function load(code: string): void {
  if (requested.has(code) || !hasFlag(code)) return;
  requested.add(code);
  countryFlagLoaders[code]!().then(
    (module) => {
      loaded.set(code, imageFlag(module.default));
      for (const listener of listeners) listener();
    },
    // Offline or a failed chunk: a later mount tries again.
    () => requested.delete(code),
  );
}

export function CountryFlag({
  code,
  label,
  className,
}: Readonly<{
  /** ISO 3166-1 alpha-2, in either case; an empty or unknown code draws an empty slot. */
  code: string;
  /** What the flag stands for, when no name sits next to it (see `Flag`). */
  label?: string;
  className?: string;
}>) {
  const key = code.trim().toUpperCase();
  const known = hasFlag(key);
  useEffect(() => {
    if (known) load(key);
  }, [key, known]);
  const icon = useSyncExternalStore(
    subscribe,
    () => loaded.get(key),
    () => loaded.get(key),
  );
  if (icon) return <Flag icon={icon} label={label} className={className} />;
  // While it loads (a muted block) and for a code without a flag (nothing): the flag's size, so the names stay in line.
  return (
    <span
      aria-hidden
      data-slot="flag"
      data-country-flag={known ? 'loading' : 'none'}
      className={cn('inline-flex h-3.5 w-[21px] shrink-0 rounded-[3px]', known && 'bg-muted', className)}
    />
  );
}
