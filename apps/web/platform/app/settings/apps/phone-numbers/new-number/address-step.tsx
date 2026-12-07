import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { z } from 'zod';
import type {
  CoverageCity,
  RegistrationAddress,
  RegistrationProblem,
  RegistrationRequirement,
} from '@weldsuite/app-api-client/schemas/phone-number-registration';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { Input } from '@weldsuite/ui/components/input';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { RadioGroup, RadioGroupItem } from '@weldsuite/ui/components/radio-group';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { fillTemplate } from '@weldsuite/ui/lib/ui-text';
import { getTranslations } from '@/lib/i18n';
import {
  useCreateRegistrationAddress,
  useRegistrationAddresses,
} from '@/hooks/queries/use-phone-number-registration-queries';
import { addressScope } from '@/lib/telephony/registration';
import { CityPicker } from './city-picker';
import { COUNTRIES, localizedCountryName } from './countries';
import { ProblemList } from './problem-list';

interface AddressValues {
  address: string;
  cityName: string;
  postalCode: string;
  countryCode: string;
}

interface AddressFormProps {
  requirement: RegistrationRequirement;
  identityId: string;
  /** The city the number was searched in: where an address in the number's city or area starts. */
  searchCity: CoverageCity | null;
  onSaved: (address: RegistrationAddress) => void;
  onCancel?: () => void;
}

function AddressForm({ requirement, identityId, searchCity, onSaved, onCancel }: Readonly<AddressFormProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.address;
  const scope = addressScope(requirement.addressAreaLevel);
  const needsCity = scope === 'area' || scope === 'city';
  const countryFixed = scope !== 'anywhere';
  const createAddress = useCreateRegistrationAddress();
  const [city, setCity] = useState<CoverageCity | null>(needsCity ? searchCity : null);
  const [cityMissing, setCityMissing] = useState(false);

  const schema = z.object({
    address: z.string().trim().min(1, t.errors.required).max(200),
    cityName: needsCity ? z.string() : z.string().trim().min(1, t.errors.required),
    postalCode: z.string().trim().min(1, t.errors.required).max(20),
    countryCode: z.string().min(2),
  });
  const form = useForm<AddressValues>({
    resolver: zodResolver(schema),
    defaultValues: { address: '', cityName: searchCity?.name ?? '', postalCode: '', countryCode: requirement.countryCode },
    mode: 'onBlur',
  });

  const onSubmit = form.handleSubmit(async (values) => {
    if (needsCity && !city) {
      setCityMissing(true);
      return;
    }
    try {
      const saved = await createAddress.mutateAsync({
        identityId,
        countryCode: countryFixed ? requirement.countryCode : values.countryCode,
        address: values.address.trim(),
        cityName: needsCity && city ? city.name : values.cityName.trim(),
        postalCode: values.postalCode.trim(),
        ...(needsCity && city ? { cityId: city.id, ...(city.areaId ? { areaId: city.areaId } : {}) } : {}),
      });
      toast.success(t.saved);
      onSaved(saved);
    } catch {
      toast.error(t.saveFailed);
    }
  });

  return (
    <Form {...form}>
      <form onSubmit={onSubmit} noValidate className="space-y-4" aria-label={t.createTitle}>
        <FormField
          control={form.control}
          name="address"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t.fields.address}</FormLabel>
              <FormControl>
                <Textarea {...field} rows={2} maxLength={200} autoComplete="street-address" disabled={createAddress.isPending} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />
        {needsCity ? (
          <CityPicker
            country={requirement.countryCode}
            value={city}
            onChange={(next) => {
              setCity(next);
              setCityMissing(false);
            }}
            label={t.fields.cityName}
            invalid={cityMissing}
          />
        ) : (
          <FormField
            control={form.control}
            name="cityName"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t.fields.cityName}</FormLabel>
                <FormControl>
                  <Input {...field} maxLength={100} autoComplete="address-level2" disabled={createAddress.isPending} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        )}
        {cityMissing ? (
          <p role="alert" className="text-sm text-destructive">
            {t.errors.required}
          </p>
        ) : null}
        <div className="grid grid-cols-1 gap-4 @lg:grid-cols-2">
          <FormField
            control={form.control}
            name="postalCode"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t.fields.postalCode}</FormLabel>
                <FormControl>
                  <Input {...field} maxLength={20} autoComplete="postal-code" disabled={createAddress.isPending} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="countryCode"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t.fields.countryCode}</FormLabel>
                {countryFixed ? (
                  <FormControl>
                    <Input value={localizedCountryName(requirement.countryCode)} readOnly />
                  </FormControl>
                ) : (
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {COUNTRIES.map((country) => (
                        <SelectItem key={country.code} value={country.code}>
                          {country.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <FormMessage />
              </FormItem>
            )}
          />
        </div>
        <div className="flex gap-2">
          <Button type="submit" disabled={createAddress.isPending}>
            {createAddress.isPending ? (
              <>
                <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden="true" />
                {t.saving}
              </>
            ) : (
              t.save
            )}
          </Button>
          {onCancel ? (
            <Button type="button" variant="outline" onClick={onCancel} disabled={createAddress.isPending}>
              {getTranslations('settings').phoneNumbers.newNumber.nav.back}
            </Button>
          ) : null}
        </div>
      </form>
    </Form>
  );
}

export interface AddressStepProps {
  requirement: RegistrationRequirement;
  identityId: string;
  addressId: string | null;
  onSelect: (address: RegistrationAddress) => void;
  /** The number's area or city, named in where the address must be. */
  areaName: string | null;
  searchCity: CoverageCity | null;
  problems?: readonly RegistrationProblem[];
}

/** Step: the address of the identity, within where the requirement allows it. */
export function AddressStep({
  requirement,
  identityId,
  addressId,
  onSelect,
  areaName,
  searchCity,
  problems,
}: Readonly<AddressStepProps>) {
  const t = getTranslations('settings').phoneNumbers.newNumber.address;
  const scope = addressScope(requirement.addressAreaLevel);
  const { data: addresses = [], isLoading, isError } = useRegistrationAddresses(identityId);
  const [creating, setCreating] = useState(false);

  const usable = addresses.filter(
    (a) => scope === 'anywhere' || a.countryCode.toUpperCase() === requirement.countryCode.toUpperCase(),
  );
  const showForm = creating || (!isLoading && usable.length === 0);

  const scopeText = {
    anywhere: t.scopeAnywhere,
    country: fillTemplate(t.scopeCountry, { country: localizedCountryName(requirement.countryCode) }),
    area: fillTemplate(t.scopeArea, { area: areaName ?? localizedCountryName(requirement.countryCode) }),
    city: fillTemplate(t.scopeCity, { area: areaName ?? localizedCountryName(requirement.countryCode) }),
  }[scope];

  if (isLoading) return <InlineSpinner />;

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-semibold">{t.title}</h2>
        <p className="text-sm text-muted-foreground">{t.description}</p>
        <p className="mt-1 text-sm font-medium">{scopeText}</p>
      </div>
      <ProblemList problems={problems} />
      {isError ? <ErrorBanner error={t.saveFailed} /> : null}

      {usable.length > 0 ? (
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t.existing}</legend>
          <RadioGroup
            value={addressId ?? ''}
            onValueChange={(id) => {
              const picked = usable.find((a) => a.id === id);
              if (picked) onSelect(picked);
            }}
          >
            {usable.map((address) => (
              <label
                key={address.id}
                className="flex cursor-pointer items-center gap-3 rounded-md border border-border px-3 py-2.5 has-[:checked]:border-primary"
              >
                <RadioGroupItem value={address.id} />
                <span className="flex-1 text-sm">
                  {address.address}, {address.postalCode} {address.cityName}
                  <span className="ml-2 text-muted-foreground">{address.countryCode}</span>
                </span>
              </label>
            ))}
          </RadioGroup>
          {!showForm ? (
            <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
              <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              {t.createTitle}
            </Button>
          ) : null}
        </fieldset>
      ) : (
        <p className="text-sm text-muted-foreground">{t.none}</p>
      )}

      {showForm ? (
        <section className="space-y-4 rounded-md border border-border p-4" aria-label={t.createTitle}>
          <h3 className="text-sm font-medium">{t.createTitle}</h3>
          <AddressForm
            requirement={requirement}
            identityId={identityId}
            searchCity={searchCity}
            onSaved={(address) => {
              onSelect(address);
              setCreating(false);
            }}
            onCancel={usable.length > 0 ? () => setCreating(false) : undefined}
          />
        </section>
      ) : null}
    </div>
  );
}
