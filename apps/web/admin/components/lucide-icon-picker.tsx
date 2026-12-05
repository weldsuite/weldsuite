'use client';

import { useMemo, useState } from 'react';
import * as LucideIcons from 'lucide-react';
import { Search, X, HelpCircle, type LucideIcon } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { cn } from '@/lib/utils';
import { adminCopy, fill, formatNumber } from '@/lib/i18n';

const SKIP = new Set([
  'createLucideIcon',
  'default',
  'icons',
  'Icon',
  'LucideIcon',
  'LucideProps',
  'IconNode',
  'IconNodeChild',
  'IconNodeChildren',
]);

const ICON_NAMES: string[] = Object.keys(LucideIcons)
  .filter((key) => {
    if (SKIP.has(key)) return false;
    if (!/^[A-Z]/.test(key)) return false;
    if (key.endsWith('Icon')) return false; // duplicate "*Icon" aliases
    const Comp = (LucideIcons as Record<string, unknown>)[key];
    return typeof Comp === 'object' || typeof Comp === 'function';
  })
  .sort((a, b) => a.localeCompare(b));

export function getLucideComponent(name: string | null | undefined): LucideIcon | null {
  if (!name) return null;
  const Comp = (LucideIcons as Record<string, unknown>)[name];
  if (typeof Comp === 'function' || (typeof Comp === 'object' && Comp !== null)) {
    return Comp as LucideIcon;
  }
  return null;
}

export function LucideIconPreview({
  name,
  className,
}: Readonly<{
  name: string | null | undefined;
  className?: string;
}>) {
  const Comp = getLucideComponent(name);
  if (Comp) return <Comp className={className} />;
  return <HelpCircle className={cn('text-muted-foreground', className)} />;
}

export function LucideIconPicker({
  value,
  onChange,
}: Readonly<{
  value: string;
  onChange: (name: string) => void;
}>) {
  const copy = adminCopy();
  const t = copy.appCatalog.iconPicker;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ICON_NAMES.slice(0, 96);
    return ICON_NAMES.filter((n) => n.toLowerCase().includes(q)).slice(0, 200);
  }, [query]);

  const Selected = getLucideComponent(value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className="justify-start gap-2 font-normal">
          <span className="flex h-6 w-6 items-center justify-center rounded bg-muted">
            {Selected ? (
              <Selected className="h-4 w-4" />
            ) : (
              <HelpCircle className="h-4 w-4 text-muted-foreground" />
            )}
          </span>
          <span className="font-mono text-xs">{value || t.pick}</span>
        </Button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-[420px] p-3">
        <div className="relative mb-3">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.search}
            className="px-8"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              aria-label={copy.shared.clear}
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="max-h-72 overflow-y-auto">
          {filtered.length === 0 ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              {fill(t.noMatch, { query })}
            </div>
          ) : (
            <div className="grid grid-cols-8 gap-1">
              {filtered.map((name) => {
                const Comp = getLucideComponent(name);
                if (!Comp) return null;
                const isActive = name === value;
                return (
                  <button
                    key={name}
                    type="button"
                    title={name}
                    onClick={() => {
                      onChange(name);
                      setOpen(false);
                    }}
                    className={cn(
                      'flex h-10 w-10 items-center justify-center rounded-md transition-colors',
                      isActive ? 'bg-accent ring-2 ring-ring' : 'hover:bg-accent',
                    )}
                  >
                    <Comp className="h-5 w-5" />
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between border-t pt-2 text-xs text-muted-foreground">
          <span>
            {query
              ? fill(t.matches, { count: formatNumber(filtered.length) })
              : fill(t.showing, { shown: formatNumber(filtered.length), total: formatNumber(ICON_NAMES.length) })}
          </span>
          <a
            href="https://lucide.dev/icons"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-foreground"
          >
            {t.browseAll}
          </a>
        </div>
      </PopoverContent>
    </Popover>
  );
}
