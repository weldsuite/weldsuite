import { useState, type FormEvent } from 'react';
import { Check, ChevronsUpDown, Loader2, Search, ShieldCheck } from 'lucide-react';
import type {
  AvailableDid,
  CoverageCity,
  NumberBilling,
  NumberGroup,
  NumberReservation,
  NumberSearchResult,
  PhoneNumberType,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@weldsuite/ui/components/command';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { cn } from '@weldsuite/ui/lib/utils';
import { getLocale, getTranslations } from '@/lib/i18n';
import { useTranslations } from '@weldsuite/i18n/client';
import { CREDITS_PAY, billingProblem, priceText } from '@/lib/telephony/number-billing';
import { needsCity, numberTypesForCountry, toE164 } from '@/lib/telephony/registration';
import { BillingProblemBanner } from './billing-problem-banner';
import { CityPicker } from './city-picker';
import { COUNTRIES } from './countries';

type Strings = ReturnType<typeof getTranslations<'settings'>>['phoneNumbers']['newNumber'];

const TYPE_LABEL_KEY = {
  local: 'local',
  national: 'national',
  mobile: 'mobile',
  toll_free: 'tollFree',
} as const satisfies Record<PhoneNumberType, keyof Strings['search']['types']>;

export function numberTypeText(type: PhoneNumberType, t: Strings): string {
  return t.search.types[TYPE_LABEL_KEY[type]];
}

/** What the charge now covers: the rest of the month of whoever pays it. */
function firstChargeHint(billing: NumberBilling, t: Strings): string {
  switch (billing.payer) {
    case 'plan':
      return t.search.firstChargeHintPlan;
    case 'plan_required':
      return t.search.firstChargeHintFirstMonth;
    default:
      return t.search.firstChargeHint;
  }
}

function needsText(group: NumberGroup, t: Strings): string {
  switch (group.registration) {
    case 'none':
      return t.search.needsNothing;
    case 'details':
      return t.search.needsDetails;
    default:
      return t.search.needsDocuments;
  }
}

function groupTitle(group: NumberGroup, t: Strings): string {
  const area = group.areaName || t.search.anyArea;
  return group.prefix ? `${area} (+${group.prefix.replace(/^\+/, '')})` : area;
}

interface GroupCardProps {
  group: NumberGroup;
  billing: NumberBilling;
  selected: boolean;
  onSelect: () => void;
  t: Strings;
}

function GroupCard({ group, billing, selected, onSelect, t }: Readonly<GroupCardProps>) {
  const needsRegistration = group.registration !== 'none';
  return (
    <div
      className={cn(
        'space-y-3 rounded-lg border bg-background p-4',
        selected ? 'border-primary ring-1 ring-primary' : 'border-border',
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{groupTitle(group, t)}</h3>
          <p className="text-xs text-muted-foreground">{numberTypeText(group.numberType, t)}</p>
        </div>
        <Button type="button" size="sm" variant={selected ? 'default' : 'outline'} aria-pressed={selected} onClick={onSelect}>
          {selected ? <Check className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> : null}
          {selected ? t.search.selectedGroup : t.search.selectGroup}
        </Button>
      </div>

      <dl className="grid grid-cols-2 gap-3 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">{t.search.monthly}</dt>
          <dd className="font-medium">{priceText(group.monthlyPriceTokens, billing, t)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t.search.firstCharge}</dt>
          <dd className="font-medium">{priceText(group.firstChargeTokens, billing, t)}</dd>
          <dd className="text-xs text-muted-foreground">{firstChargeHint(billing, t)}</dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={needsRegistration ? 'warning' : 'success'} className="whitespace-normal text-left">
          {needsText(group, t)}
        </Badge>
        {group.features.includes('emergency') ? (
          <Badge variant="secondary" className="gap-1">
            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
            {t.search.emergencyAvailable}
          </Badge>
        ) : null}
      </div>

      {group.restrictionMessage ? (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium">{t.search.restrictionLabel}: </span>
          {group.restrictionMessage}
        </p>
      ) : null}
    </div>
  );
}

/** The country, searched by name or dialling prefix. */
function CountryPicker({ country, onCountryChange }: Readonly<{ country: string; onCountryChange: (country: string) => void }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  const st = useTranslations();
  const [open, setOpen] = useState(false);
  const selected = COUNTRIES.find((c) => c.code === country);
  return (
    <div className="space-y-2">
      <Label>{t.search.countryLabel}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            className="w-full justify-between font-normal"
          >
            {selected ? `${selected.name} (${selected.prefix})` : t.search.selectCountry}
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
          <Command>
            <CommandInput placeholder={st('sweep.settings.newNumber.searchCountryPlaceholder')} />
            <CommandList>
              <CommandEmpty>{st('sweep.settings.newNumber.noCountryFound')}</CommandEmpty>
              <CommandGroup>
                {COUNTRIES.map((c) => (
                  <CommandItem
                    key={c.code}
                    value={`${c.name} ${c.prefix}`}
                    onSelect={() => {
                      onCountryChange(c.code);
                      setOpen(false);
                    }}
                  >
                    {c.name} ({c.prefix})
                    <Check className={cn('ml-auto h-4 w-4', country === c.code ? 'opacity-100' : 'opacity-0')} aria-hidden="true" />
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

/** The groups the search found, each with its price and what it needs. */
function GroupList({
  groups,
  billing,
  selectedGroup,
  onSelectGroup,
}: Readonly<{
  groups: readonly NumberGroup[];
  billing: NumberBilling;
  selectedGroup: NumberGroup | null;
  onSelectGroup: (group: NumberGroup) => void;
}>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  if (groups.length === 0) return <EmptyText>{t.search.noGroups}</EmptyText>;
  return (
    <section className="space-y-3" aria-label={t.search.groupsTitle}>
      <h2 className="text-sm font-semibold">{t.search.groupsTitle}</h2>
      <div className="grid grid-cols-1 gap-3 @2xl:grid-cols-2">
        {groups.map((group) => (
          <GroupCard
            key={group.id}
            group={group}
            billing={billing}
            selected={selectedGroup?.id === group.id}
            onSelect={() => onSelectGroup(group)}
            t={t}
          />
        ))}
      </div>
      {billing.payer === 'credits' ? null : <p className="text-xs text-muted-foreground">{t.search.pricesPlan}</p>}
    </section>
  );
}

/** A specific number of the group, held with a reservation once picked. */
function NumberPicker({
  numbers,
  picked,
  onPick,
  isReserving,
  reserveFailed,
  reservation,
}: Readonly<{
  numbers: readonly AvailableDid[];
  picked: AvailableDid | null;
  onPick: (number: AvailableDid) => void;
  isReserving: boolean;
  reserveFailed: boolean;
  reservation: NumberReservation | null;
}>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-semibold">{t.search.pickNumber}</legend>
      <p className="text-xs text-muted-foreground">{t.search.pickNumberHint}</p>
      <RadioGroup
        value={picked?.id ?? ''}
        onValueChange={(id) => {
          const next = numbers.find((n) => n.id === id);
          if (next) onPick(next);
        }}
        className="gap-2"
      >
        {numbers.map((number) => (
          <label
            key={number.id}
            className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2.5 font-mono text-sm has-[:checked]:border-primary"
          >
            <RadioGroupItem value={number.id} disabled={isReserving} />
            {toE164(number.number)}
          </label>
        ))}
      </RadioGroup>
      {isReserving ? (
        <output className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
          {t.search.searching}
        </output>
      ) : null}
      {reservation && picked ? (
        <output className="block text-xs text-muted-foreground">
          {fillTemplate(t.search.heldUntil, {
            time: new Intl.DateTimeFormat(getLocale(), { timeStyle: 'short' }).format(new Date(reservation.expiresAt)),
          })}
        </output>
      ) : null}
      {reserveFailed ? <ErrorBanner error={t.search.reserveFailed} /> : null}
    </fieldset>
  );
}

/** The city a local number is searched in, with the error when the search was tried without one. */
function CityField({
  country,
  city,
  missing,
  onCityChange,
}: Readonly<{ country: string; city: CoverageCity | null; missing: boolean; onCityChange: (city: CoverageCity | null) => void }>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  return (
    <div className="space-y-1">
      <CityPicker country={country} value={city} onChange={onCityChange} hint={t.search.cityHint} invalid={missing} />
      {missing ? (
        <p role="alert" className="text-sm text-destructive">
          {t.search.cityNeeded}
        </p>
      ) : null}
    </div>
  );
}

export interface NumberStepProps {
  country: string;
  onCountryChange: (country: string) => void;
  numberType: PhoneNumberType;
  onNumberTypeChange: (type: PhoneNumberType) => void;
  city: CoverageCity | null;
  onCityChange: (city: CoverageCity | null) => void;
  onSearch: () => void;
  isSearching: boolean;
  searchFailed: boolean;
  result: NumberSearchResult | null;
  selectedGroup: NumberGroup | null;
  onSelectGroup: (group: NumberGroup) => void;
  picked: AvailableDid | null;
  onPick: (number: AvailableDid) => void;
  isReserving: boolean;
  reserveFailed: boolean;
  reservation: NumberReservation | null;
  /** The person may see to the bill (billing:manage). */
  canManageBilling: boolean;
}

/** Step: country, number type and city, the groups found with their price and what they need, and the number to pick. */
export function NumberStep({
  country,
  onCountryChange,
  numberType,
  onNumberTypeChange,
  city,
  onCityChange,
  onSearch,
  isSearching,
  searchFailed,
  result,
  selectedGroup,
  onSelectGroup,
  picked,
  onPick,
  isReserving,
  reserveFailed,
  reservation,
  canManageBilling,
}: Readonly<NumberStepProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  const [cityMissing, setCityMissing] = useState(false);
  const types = numberTypesForCountry(country);
  const askCity = needsCity(numberType);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (askCity && !city) {
      setCityMissing(true);
      return;
    }
    setCityMissing(false);
    onSearch();
  };

  const groupNumbers = selectedGroup ? (result?.numbers ?? []).filter((n) => n.groupId === selectedGroup.id) : [];
  const canPick = Boolean(result?.canPickNumber) && groupNumbers.length > 0;
  const SearchIcon = isSearching ? Loader2 : Search;
  const billing = result?.billing ?? CREDITS_PAY;
  const problem = billingProblem(billing);

  return (
    <div className="space-y-5">
      <form onSubmit={submit} noValidate className="@container space-y-4" aria-label={t.search.searchButton}>
        <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
          <CountryPicker country={country} onCountryChange={onCountryChange} />

          <div className="space-y-2">
            <Label id="number-type-label">{t.search.numberTypeLabel}</Label>
            <Select value={numberType} onValueChange={(v) => onNumberTypeChange(v as PhoneNumberType)}>
              <SelectTrigger aria-labelledby="number-type-label">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {types.map((type) => (
                  <SelectItem key={type} value={type}>
                    {numberTypeText(type, t)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {askCity ? (
          <CityField
            country={country}
            city={city}
            missing={cityMissing}
            onCityChange={(next) => {
              onCityChange(next);
              setCityMissing(false);
            }}
          />
        ) : null}

        <Button type="submit" disabled={isSearching}>
          <SearchIcon className={cn('mr-1.5 h-4 w-4', isSearching && 'animate-spin')} aria-hidden="true" />
          {isSearching ? t.search.searching : t.search.searchButton}
        </Button>
      </form>

      {searchFailed ? <ErrorBanner error={t.search.searchFailed} /> : null}

      {/* Before the steps, so nobody registers for a number they can't buy yet. */}
      {problem && result && result.groups.length > 0 ? (
        <BillingProblemBanner problem={problem} canManageBilling={canManageBilling} />
      ) : null}

      {result ? (
        <GroupList
          groups={result.groups}
          billing={billing}
          selectedGroup={selectedGroup}
          onSelectGroup={onSelectGroup}
        />
      ) : null}

      {selectedGroup && canPick ? (
        <NumberPicker
          numbers={groupNumbers}
          picked={picked}
          onPick={onPick}
          isReserving={isReserving}
          reserveFailed={reserveFailed}
          reservation={reservation}
        />
      ) : null}

      {selectedGroup && !canPick ? (
        <InfoBanner variant="info">
          {selectedGroup.areaName
            ? fillTemplate(t.search.anyNumber, { area: selectedGroup.areaName })
            : t.search.anyNumberNoArea}
        </InfoBanner>
      ) : null}
    </div>
  );
}
