import { useId, useState } from 'react';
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
  onChange: (city: CoverageCity) => void;
  label?: string;
  hint?: string;
  invalid?: boolean;
}

/** A city of the carrier's coverage, searched by name as the person types. */
export function CityPicker({ country, value, onChange, label, hint, invalid }: Readonly<CityPickerProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.search;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const hintId = useId();
  const { data: cities = [], isFetching } = useCoverageCities(country, query, open);

  const prompt = query.trim().length < 2 ? t.cityTypeMore : isFetching ? t.searching : t.cityNoResults;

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
            aria-describedby={hint ? hintId : undefined}
            className="w-full justify-between font-normal"
          >
            {value ? (value.areaName ? `${value.name} (${value.areaName})` : value.name) : t.cityPlaceholder}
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
                {cities.map((city) => (
                  <CommandItem
                    key={city.id}
                    value={city.id}
                    onSelect={() => {
                      onChange(city);
                      setOpen(false);
                    }}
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
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
