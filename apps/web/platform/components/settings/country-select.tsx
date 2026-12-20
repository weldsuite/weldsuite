import { useCallback, useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { CountryFlag } from '@/components/country-flag';
import { useI18n } from '@/lib/i18n/provider';
import { localizedCountries } from '@/lib/constants/countries';
import { cn } from '@/lib/utils';

export interface CountryOption {
  code: string;
  name: string;
}

type TriggerProps = Omit<ComponentPropsWithoutRef<typeof Button>, 'value' | 'onChange' | 'children'>;

export interface CountrySelectProps extends TriggerProps {
  /** ISO 3166 alpha-2 code, or '' for none. */
  value: string | null | undefined;
  onChange: (code: string) => void;
  placeholder?: string;
}

/** How far outside the list's visible part a row's flag starts loading. */
const FLAG_PRELOAD_MARGIN = '96px 0px';

/**
 * Which rows of the open list have come near its visible part, by country
 * code. cmdk mounts every row, not only the ones in view, so a row shows a
 * placeholder until then and its flag loads only once it gets close: opening
 * the picker loads the dozen or so flags in sight, and scrolling or searching
 * loads the rest as they come up. One observer watches the list; a row is no
 * longer watched once it has been seen. Without `IntersectionObserver` every
 * row counts as seen.
 */
function useRowsInView() {
  const [seen, setSeen] = useState<ReadonlySet<string>>(() => new Set());
  const observer = useRef<{ root: Element; io: IntersectionObserver } | null>(null);

  useEffect(() => () => observer.current?.io.disconnect(), []);

  // A ref callback for a row's placeholder, which carries `data-country`.
  const watch = useCallback((row: HTMLElement | null) => {
    // The list's scroll container; a new one each time the picker opens.
    const root = row?.closest('[cmdk-list]');
    if (!row || !root) return undefined;
    if (observer.current?.root !== root) {
      observer.current?.io.disconnect();
      observer.current = {
        root,
        io: new IntersectionObserver(
          (entries, io) => {
            const codes: string[] = [];
            for (const entry of entries) {
              if (!entry.isIntersecting) continue;
              io.unobserve(entry.target);
              const code = entry.target instanceof HTMLElement ? entry.target.dataset.country : undefined;
              if (code) codes.push(code);
            }
            if (codes.length > 0) setSeen((prev) => new Set([...prev, ...codes]));
          },
          { root, rootMargin: FLAG_PRELOAD_MARGIN },
        ),
      };
    }
    const { io } = observer.current;
    io.observe(row);
    return () => io.unobserve(row);
  }, []);

  const canWatch = typeof IntersectionObserver !== 'undefined';
  const isSeen = useCallback((code: string) => !canWatch || seen.has(code), [canWatch, seen]);
  return { isSeen, watch };
}

/**
 * Searchable country picker (ISO alpha-2 codes) shared by Business settings and
 * the Billing details dialog, so both offer the same full list. Each country
 * shows its flag (`CountryFlag`), loaded once its row comes into view (see
 * `useRowsInView`). Extra props
 * (`id`, `aria-invalid`, `aria-describedby`, ... as a shadcn `FormControl`
 * passes them) land on the trigger button.
 */
export function CountrySelect({ value, onChange, placeholder, className, disabled, ...triggerProps }: Readonly<CountrySelectProps>) {
  const { language, t } = useI18n();
  const st = useTranslations();
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const { isSeen, watch } = useRowsInView();
  const countries = useMemo(() => localizedCountries(language), [language]);
  const selected = countries.find((country) => country.code === value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn('w-full justify-between font-normal', !selected && 'text-muted-foreground', className)}
          {...triggerProps}
        >
          <span className="flex min-w-0 items-center gap-2">
            {selected && <CountryFlag code={selected.code} />}
            <span className="truncate">{selected ? selected.name : placeholder ?? t.settings.generalSettings.selectCountry}</span>
          </span>
          <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] min-w-[var(--radix-popover-trigger-width)] p-0"
        align="start"
        onOpenAutoFocus={() => {
          // Scroll the current country into view instead of opening at "A".
          requestAnimationFrame(() => {
            const list = listRef.current;
            const item = list?.querySelector<HTMLElement>('[cmdk-item][data-selected="true"]');
            if (!list || !item) return;
            const offset = item.offsetTop - list.clientHeight * 0.6 + item.clientHeight / 2;
            list.scrollTop = Math.max(0, offset);
          });
        }}
      >
        <Command defaultValue={selected ? `${selected.name} ${selected.code}` : undefined}>
          <CommandInput placeholder={st('sweep.settings.business.searchCountryPlaceholder')} />
          <CommandList
            ref={listRef}
            className="max-h-[240px] [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-muted-foreground/20 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-track]:bg-transparent"
          >
            <CommandEmpty>{st('sweep.settings.business.noCountryFound')}</CommandEmpty>
            <CommandGroup className="pr-0">
              {countries.map((country) => {
                const isCurrent = value === country.code;
                return (
                  <CommandItem
                    key={country.code}
                    value={`${country.name} ${country.code}`}
                    onSelect={() => {
                      onChange(country.code);
                      setOpen(false);
                    }}
                    className={cn('flex justify-between', isCurrent && 'bg-accent text-accent-foreground')}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {isSeen(country.code) ? (
                        <CountryFlag code={country.code} />
                      ) : (
                        // The flag's size and loading look (`CountryFlag`), until the row is near the view.
                        <span
                          ref={watch}
                          aria-hidden
                          data-country={country.code}
                          className="inline-flex h-3.5 w-[21px] shrink-0 rounded-[3px] bg-muted"
                        />
                      )}
                      <span className="truncate">{country.name}</span>
                    </span>
                    <Check className={cn('h-4 w-4', isCurrent ? 'opacity-100' : 'opacity-0')} />
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
