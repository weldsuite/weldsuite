import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import type { OssRateOption } from '@/lib/api/domains/weldbooks-sales';
import { useI18n } from '@/lib/i18n/provider';
import { NO_TAX_RATE } from '@/lib/weldbooks/document-tax';
import { taxRateLabel, type TaxRateOption } from '@/lib/weldbooks/tax-rate-options';
import { useCountryLabel } from '@/lib/weldbooks/use-country-label';

/** The tax rate of a line: the company's own rates, and under the One-Stop Shop those of the customer's country. */
export function LineTaxRateSelect({
  id,
  label,
  noTaxLabel,
  value,
  onChange,
  taxRates,
  otherCountryRates = [],
}: Readonly<{
  id: string;
  label: string;
  noTaxLabel: string;
  value: string | null | undefined;
  onChange: (next: string | null) => void;
  taxRates: readonly TaxRateOption[];
  otherCountryRates?: readonly OssRateOption[];
}>) {
  const { t } = useI18n();
  const copy = t.weldbooksNl.oss;
  const countryLabel = useCountryLabel();
  return (
    <div className="space-y-2 md:col-span-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value ?? NO_TAX_RATE} onValueChange={(val) => onChange(val === NO_TAX_RATE ? null : val)}>
        <SelectTrigger id={id} className="shadow-none">
          <SelectValue placeholder={noTaxLabel} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_TAX_RATE}>{noTaxLabel}</SelectItem>
          {taxRates.map((rate) => (
            <SelectItem key={rate.id} value={rate.id}>
              {taxRateLabel(rate)}
            </SelectItem>
          ))}
          {otherCountryRates.length > 0 ? (
            <SelectGroup>
              <SelectLabel>{copy.title}</SelectLabel>
              {otherCountryRates.map((rate) => (
                <SelectItem key={rate.id} value={rate.id}>
                  {copy.rateOption
                    .replace('{country}', countryLabel(rate.country))
                    .replace('{rate}', rate.rate)
                    .replace('{supply}', copy.supply[rate.supply])}
                </SelectItem>
              ))}
            </SelectGroup>
          ) : null}
        </SelectContent>
      </Select>
    </div>
  );
}
