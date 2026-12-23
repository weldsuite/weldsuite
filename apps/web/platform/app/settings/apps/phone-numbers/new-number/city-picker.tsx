import { useState } from 'react';
import { ChevronsUpDown } from 'lucide-react';
import type { CoverageCity } from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@weldsuite/ui/components/command';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { getTranslations } from '@/lib/i18n';
import { useCoverageCities } from '@/hooks/queries/use-phone-number-registration-queries';

interface CityPickerProps {
  country: string;
  value: CoverageCity | null;
  /** `null` when the person goes back to any city; only with `anyLabel`. */
  onChange: (city: CoverageCity | null) => void;
  label?: string;
  /** Makes the city optional: the first choice, shown while none is picked ("All cities"). */
  anyLabel?: string;
  invalid?: boolean;
}

/** A city as the picker shows it: with its area when the carrier names one. */
function cityLabel(city: CoverageCity): string {
  return city.areaName ? `${city.name} (${city.areaName})` : city.name;
}

/** What the empty list says: type more, searching, or nothing found. */
function searchPrompt(query: string, isFetching: boolean, t: { cityTypeMore: string; searching: string; cityNoResults: string }) {
  if (query.trim().length < 2) return t.cityTypeMore;
  return isFetching ? t.searching : t.cityNoResults;
}

/** A city of the carrier's coverage, searched by name as the person types. */
export function CityPicker({ country, value, onChange, label, anyLabel, invalid }: Readonly<CityPickerProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.search;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const { data: cities = [], isFetching } = useCoverageCities(country, query, open);

  const prompt = searchPrompt(query, isFetching, t);

  const choose = (city: CoverageCity | null) => {
    onChange(city);
    setOpen(false);
    // Opened again, the picker starts over instead of at the last search.
    setQuery('');
  };

  return (
    <div className="space-y-2">
      <Label>{label ?? t.cityLabel}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-invalid={invalid || undefined}
            className="w-full justify-between font-normal"
          >
            {value ? cityLabel(value) : (anyLabel ?? t.cityPlaceholder)}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
          {/* The list is the server's answer to the typed prefix, so cmdk does not filter it again. */}
          <Command shouldFilter={false}>
            <CommandInput value={query} onValueChange={setQuery} placeholder={t.cityPlaceholder} />
            <CommandList>
              <CommandEmpty>{prompt}</CommandEmpty>
              <CommandGroup>
                {anyLabel && query.trim() === '' ? (
                  <CommandItem
                    value="any"
                    onSelect={() => choose(null)}
                  >
                    {anyLabel}
                  </CommandItem>
                ) : null}
                {cities.map((city) => (
                  <CommandItem
                    key={city.id}
                    value={city.id}
                    onSelect={() => choose(city)}
                  >
                    {city.name}
                    {city.areaName ? <span className="ml-2 text-xs text-muted-foreground">{city.areaName}</span> : null}
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
