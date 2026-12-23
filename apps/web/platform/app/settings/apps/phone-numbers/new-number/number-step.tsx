import { useId, useState, type ReactNode } from 'react';
import { Check, ChevronsUpDown, Loader2, ShieldCheck, ShoppingCart } from 'lucide-react';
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
import { ErrorBanner, ErrorState } from '@weldsuite/ui/components/error-banner';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Label } from '@weldsuite/ui/components/label';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { ListSkeleton, ScreenSkeleton } from '@weldsuite/ui/components/screen-skeleton';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { cn } from '@weldsuite/ui/lib/utils';
import { CountryFlag } from '@/components/country-flag';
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

interface GroupRowProps {
  group: NumberGroup;
  billing: NumberBilling;
  selected: boolean;
  onSelect: () => void;
  t: Strings;
}

/** One group of the results, the same row as a domain in WeldHost's search: the name, its price, and the cart button. */
function GroupRow({ group, billing, selected, onSelect, t }: Readonly<GroupRowProps>) {
  const titleId = useId();
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-3 transition-colors hover:bg-muted/50">
      <h3 id={titleId} className="min-w-0 flex-1 truncate text-sm font-medium text-foreground md:text-base">
        {groupTitle(group, t)}
      </h3>

      <div className="flex shrink-0 items-center gap-2 md:gap-3">
        <p className="min-w-[70px] text-right text-sm font-medium text-foreground md:min-w-[100px] md:text-base">
          {fillTemplate(t.perMonth, { price: priceText(group.monthlyPriceTokens, billing, t) })}
        </p>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          className={cn(
            'border',
            selected
              ? 'border-primary bg-primary hover:bg-primary/90 dark:hover:bg-primary/90'
              : 'border-input hover:bg-muted/50',
          )}
          aria-label={selected ? t.search.selectedGroup : t.search.selectGroup}
          // The rows' buttons share a name; the title says which number this one is for.
          aria-describedby={titleId}
          aria-pressed={selected}
          onClick={onSelect}
        >
          {selected ? (
            <Check className="text-primary-foreground" aria-hidden="true" />
          ) : (
            <ShoppingCart className="text-muted-foreground" aria-hidden="true" />
          )}
        </Button>
      </div>
    </div>
  );
}

/** What the selected group needs and offers, under its row: the rows themselves stay one line. */
function GroupFacts({ group, t }: Readonly<{ group: NumberGroup; t: Strings }>) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={group.registration === 'none' ? 'success' : 'warning'} className="whitespace-normal text-left">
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
  const labelId = useId();
  const valueId = useId();
  const selected = COUNTRIES.find((c) => c.code === country);
  return (
    <div className="space-y-2">
      <Label id={labelId}>{t.search.countryLabel}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="outline"
            role="combobox"
            aria-labelledby={`${labelId} ${valueId}`}
            aria-expanded={open}
            className="w-full justify-between font-normal"
          >
            <span className="flex min-w-0 items-center gap-2">
              {selected ? <CountryFlag code={selected.code} /> : null}
              <span id={valueId} className="truncate">
                {selected ? `${selected.name} (${selected.prefix})` : t.search.selectCountry}
              </span>
            </span>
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
                    <CountryFlag code={c.code} />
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

/** The rows shown at first, and added by each "Show more": a whole country can have hundreds of groups. */
const GROUPS_PER_PAGE = 50;

/** The groups the search found, each with its price; what the selected one needs, and `detail`, open under it. */
function GroupList({
  groups,
  billing,
  selectedGroup,
  onSelectGroup,
  detail,
}: Readonly<{
  groups: readonly NumberGroup[];
  billing: NumberBilling;
  selectedGroup: NumberGroup | null;
  onSelectGroup: (group: NumberGroup) => void;
  detail: ReactNode;
}>) {
  const t = getTranslations('settings').phoneNumbers.newNumber;
  // Coming back to the step, the selected group is shown however far down it is.
  const [shown, setShown] = useState(() =>
    Math.max(GROUPS_PER_PAGE, groups.findIndex((group) => group.id === selectedGroup?.id) + 1),
  );
  if (groups.length === 0) return <EmptyText>{t.search.noGroups}</EmptyText>;
  return (
    <section className="space-y-3" aria-label={t.search.groupsTitle}>
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">{t.search.groupsTitle}</h2>
        {billing.payer === 'credits' ? null : <p className="text-xs text-muted-foreground">{t.search.pricesPlan}</p>}
      </div>
      <div className="divide-y divide-border rounded-lg border border-border bg-card">
        {groups.slice(0, shown).map((group) => {
          const selected = selectedGroup?.id === group.id;
          return (
            <div key={group.id}>
              <GroupRow
                group={group}
                billing={billing}
                selected={selected}
                onSelect={() => onSelectGroup(group)}
                t={t}
              />
              {selected ? (
                <div className="space-y-3 px-3 pt-1 pb-3">
                  <GroupFacts group={group} t={t} />
                  {detail}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
      {groups.length > shown ? (
        <Button type="button" variant="outline" size="sm" onClick={() => setShown(shown + GROUPS_PER_PAGE)}>
          {t.search.showMore}
        </Button>
      ) : null}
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

export interface NumberStepProps {
  country: string;
  onCountryChange: (country: string) => void;
  numberType: PhoneNumberType;
  onNumberTypeChange: (type: PhoneNumberType) => void;
  city: CoverageCity | null;
  onCityChange: (city: CoverageCity | null) => void;
  isSearching: boolean;
  searchFailed: boolean;
  onRetrySearch: () => void;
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

/** Step: country, number type and city, the groups they find with their price and what they need, and the number to pick. */
export function NumberStep({
  country,
  onCountryChange,
  numberType,
  onNumberTypeChange,
  city,
  onCityChange,
  isSearching,
  searchFailed,
  onRetrySearch,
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
  const types = numberTypesForCountry(country);

  const groupNumbers = selectedGroup ? (result?.numbers ?? []).filter((n) => n.groupId === selectedGroup.id) : [];
  // A held number is no longer for sale, so a newer search leaves it out: it stays in the list for the person holding it.
  const numbers =
    picked && !groupNumbers.some((n) => n.id === picked.id) ? [picked, ...groupNumbers] : groupNumbers;
  const canPick = Boolean(result?.canPickNumber) && numbers.length > 0;
  const billing = result?.billing ?? CREDITS_PAY;
  const problem = billingProblem(billing);

  return (
    <div className="space-y-5">
      <div className="@container space-y-4">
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

        {needsCity(numberType) ? (
          <CityPicker country={country} value={city} onChange={onCityChange} anyLabel={t.search.allCities} />
        ) : null}
      </div>

      {isSearching ? (
        <ScreenSkeleton inline label={t.search.searching}>
          <ListSkeleton rows={6} avatar={false} lines={1} className="rounded-lg border border-border bg-card" />
        </ScreenSkeleton>
      ) : null}

      {searchFailed ? <ErrorState message={t.search.searchFailed} onRetry={onRetrySearch} /> : null}

      {/* Before the steps, so nobody registers for a number they can't buy yet. */}
      {problem && result && result.groups.length > 0 ? (
        <BillingProblemBanner problem={problem} canManageBilling={canManageBilling} />
      ) : null}

      {result ? (
        <GroupList
          // Other filters are another list: it starts at the top again.
          key={`${country}-${numberType}-${city?.id ?? ''}`}
          groups={result.groups}
          billing={billing}
          selectedGroup={selectedGroup}
          onSelectGroup={onSelectGroup}
          detail={
            canPick ? (
              <NumberPicker
                numbers={numbers}
                picked={picked}
                onPick={onPick}
                isReserving={isReserving}
                reserveFailed={reserveFailed}
                reservation={reservation}
              />
            ) : (
              <InfoBanner variant="info">
                {selectedGroup?.areaName
                  ? fillTemplate(t.search.anyNumber, { area: selectedGroup.areaName })
                  : t.search.anyNumberNoArea}
              </InfoBanner>
            )
          }
        />
      ) : null}
    </div>
  );
}
