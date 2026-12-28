import { useMemo, useRef } from 'react';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { cn } from '@/lib/utils';
import { useI18n } from '@/lib/i18n/provider';
import { countryOptions } from './countries';
import { US_STATES, toUsStateCode } from './us-states';
import { IN_STATES, findInState, toInStateName } from './in-states';
import { BR_STATES, findBrState, toBrUf } from './br-states';
import type { PostalAddress } from './postal-address';
import { mapboxToPostalAddress, needsMapboxRetrieve } from './mapbox-address';
import { LocationAutocomplete } from '@/app/weldcalendar/components/location-autocomplete';
import { retrieveLocation, type MapboxSuggestion } from '@/app/weldcalendar/lib/mapbox-search';

const NO_COUNTRY = '__none__';

/** The state as the field shows it: a USPS code for the US, a GST state name for India, a UF for Brazil. */
export function stateValueFor(country: string, state: string | null | undefined): string {
  if (country === 'US') return toUsStateCode(state);
  if (country === 'IN') return findInState(state)?.name ?? '';
  if (country === 'BR') return findBrState(state)?.uf ?? '';
  return state ?? '';
}

/** The picker's states, or null where the state is typed. US stores the code, India the name, Brazil the UF. */
export function stateOptionsFor(country: string): { code: string; name: string; value: string }[] | null {
  if (country === 'US') return US_STATES.map((s) => ({ code: s.code, name: s.name, value: s.code }));
  if (country === 'IN') return IN_STATES.map((s) => ({ code: s.code, name: s.name, value: s.name }));
  if (country === 'BR') return BR_STATES.map((s) => ({ code: s.uf, name: s.name, value: s.uf }));
  return null;
}

interface AddressFieldsProps {
  /** The address being edited. Missing fields are treated as empty. */
  value: PostalAddress | null | undefined;
  onChange: (next: PostalAddress) => void;
  /** Prefix for the input ids, so several address blocks can share a page. */
  idPrefix: string;
  disabled?: boolean;
  className?: string;
}

/**
 * Postal address inputs in the shared `PostalAddress` shape. When the country
 * is the United States the region becomes a state picker (50 states + DC,
 * stored as the USPS code) and the postal code is labelled "ZIP code". For
 * India it is a picker of the GST states and union territories (stored as the
 * state's name; the GST state code, which decides an invoice's place of
 * supply, is read from it). For Brazil it is a picker of the 27 UFs (stored as
 * the two-letter UF) and the postal code is a CEP.
 *
 * The street line searches Mapbox (limited to the chosen country, if any);
 * picking a result fills street, city, state, postal code and country. With
 * no Mapbox token it is a plain input.
 */
export function AddressFields({ value, onChange, idPrefix, disabled, className }: Readonly<AddressFieldsProps>) {
  const { t, language } = useI18n();
  const ta = t.accounting.addressFields;
  const address = value ?? {};
  const country = address.country?.trim().toUpperCase() ?? '';
  const isUs = country === 'US';
  const isIn = country === 'IN';
  const isBr = country === 'BR';
  const otherPostalCodeLabel = isBr ? ta.cep : ta.postalCode;
  const postalCodeLabel = isUs ? ta.zipCode : otherPostalCodeLabel;

  const countries = useMemo(() => countryOptions(language || 'en'), [language]);

  const update = (patch: Partial<PostalAddress>) => onChange({ ...address, ...patch });

  // The address as of the latest render, for applying a Mapbox pick after its
  // `/retrieve` comes back (by then this render's `address` may be stale).
  const latest = useRef(address);
  latest.current = address;

  const handlePick = async (suggestion: MapboxSuggestion, sessionToken: string) => {
    const full = needsMapboxRetrieve(suggestion)
      ? ((await retrieveLocation(suggestion.mapbox_id, sessionToken)) ?? suggestion)
      : suggestion;
    const picked = mapboxToPostalAddress(full);
    // Mapbox names the state; a Brazilian address stores the two-letter UF.
    if (picked.country === 'BR') picked.state = toBrUf(picked.state);
    // Line 2 (apartment, suite) isn't something Mapbox knows; keep what was typed.
    onChange({ ...latest.current, ...picked, line1: picked.line1 ?? latest.current.line1 ?? '' });
  };

  const handleCountryChange = (next: string) => {
    const code = next === NO_COUNTRY ? '' : next;
    // Moving to the US: turn a typed state name into its USPS code so the picker shows it.
    let state = address.state;
    if (code === 'US') state = toUsStateCode(address.state);
    else if (code === 'IN') state = toInStateName(address.state);
    else if (code === 'BR') state = toBrUf(address.state);
    update({ country: code, state: state ?? '' });
  };

  const id = (field: string) => `${idPrefix}-${field}`;
  const stateValue = stateValueFor(country, address.state);
  const stateOptions = stateOptionsFor(country);

  return (
    <div className={cn('grid grid-cols-1 sm:grid-cols-2 gap-4', className)}>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor={id('line1')}>{ta.line1}</Label>
        <LocationAutocomplete
          id={id('line1')}
          value={address.line1 ?? ''}
          placeholder={isBr ? ta.line1PlaceholderBr : ta.line1Placeholder}
          disabled={disabled}
          searchTypes="address,poi"
          country={country || undefined}
          onChange={(line1) => update({ line1 })}
          onSuggestionSelect={(suggestion, sessionToken) => void handlePick(suggestion, sessionToken)}
        />
      </div>
      <div className="space-y-2 sm:col-span-2">
        <Label htmlFor={id('line2')}>{ta.line2}</Label>
        <Input
          id={id('line2')}
          value={address.line2 ?? ''}
          placeholder={ta.line2Placeholder}
          autoComplete="address-line2"
          disabled={disabled}
          onChange={(e) => update({ line2: e.target.value })}
        />
      </div>
      {isBr && (
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor={id('county')}>{ta.neighborhood}</Label>
          <Input
            id={id('county')}
            value={address.county ?? ''}
            autoComplete="address-level3"
            disabled={disabled}
            onChange={(e) => update({ county: e.target.value })}
          />
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor={id('city')}>{ta.city}</Label>
        <Input
          id={id('city')}
          value={address.city ?? ''}
          autoComplete="address-level2"
          disabled={disabled}
          onChange={(e) => update({ city: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={id('state')}>{isUs ? ta.stateUs : ta.state}</Label>
        {stateOptions ? (
          <Select
            value={stateValue || undefined}
            onValueChange={(next) => update({ state: next })}
            disabled={disabled}
          >
            <SelectTrigger id={id('state')}>
              <SelectValue placeholder={ta.selectState} />
            </SelectTrigger>
            <SelectContent className={isIn || isBr ? 'max-h-72' : undefined}>
              {stateOptions.map((s) => (
                <SelectItem key={s.code} value={s.value}>
                  {s.name} ({s.code})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <Input
            id={id('state')}
            value={stateValue}
            autoComplete="address-level1"
            disabled={disabled}
            onChange={(e) => update({ state: e.target.value })}
          />
        )}
      </div>
      <div className="space-y-2">
        <Label htmlFor={id('postalCode')}>{postalCodeLabel}</Label>
        <Input
          id={id('postalCode')}
          value={address.postalCode ?? ''}
          autoComplete="postal-code"
          inputMode={isUs || isBr ? 'numeric' : undefined}
          disabled={disabled}
          onChange={(e) => update({ postalCode: e.target.value })}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={id('country')}>{ta.country}</Label>
        <Select value={country || NO_COUNTRY} onValueChange={handleCountryChange} disabled={disabled}>
          <SelectTrigger id={id('country')}>
            <SelectValue placeholder={ta.selectCountry} />
          </SelectTrigger>
          <SelectContent className="max-h-72">
            <SelectItem value={NO_COUNTRY}>{ta.noCountry}</SelectItem>
            {countries.map((c) => (
              <SelectItem key={c.code} value={c.code}>
                {c.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );
}
