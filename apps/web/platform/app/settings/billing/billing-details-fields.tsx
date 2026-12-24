import type { ReactNode } from 'react';
import type { ControllerRenderProps, UseFormReturn } from 'react-hook-form';
import { z } from 'zod';
import { Input } from '@weldsuite/ui/components/input';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { checkVatNumber, vatPlaceholderForCountry } from '@weldsuite/app-api-client/schemas/vat-number';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { CountrySelect } from '@/components/settings/country-select';
import type { BillingDetails } from './billing-details';

type I18n = ReturnType<typeof useI18n>;
type FieldProps = ControllerRenderProps<BillingDetails, keyof BillingDetails>;

/**
 * Fields marked * are required; email and VAT must be well-formed. `personal`
 * asks a private person for their own name instead of a company's.
 */
export function getBillingDetailsSchema({ t, format }: Pick<I18n, 't' | 'format'>, personal = false) {
  const v = t.settings.generalSettings.validation;
  const required = (message: string) => z.string().trim().min(1, message);
  return z
    .object({
      email: z.string().trim().min(1, v.emailRequired).pipe(z.email(v.emailRequired)),
      company: required(personal ? t.settings.billing.trialGate.nameRequired : v.companyNameRequired),
      addressLine1: required(v.addressRequired),
      addressLine2: z.string(),
      country: required(v.countryRequired),
      city: required(v.cityRequired),
      postalCode: required(v.postalCodeRequired),
      state: z.string(),
      vatNumber: z.string(),
    })
    .superRefine((data, ctx) => {
      const check = checkVatNumber(data.vatNumber, data.country);
      if (check.valid) return;
      ctx.addIssue({
        code: 'custom',
        path: ['vatNumber'],
        message: check.example
          ? format(v.vatInvalid, { country: check.prefix, example: check.example })
          : v.taxIdInvalid,
      });
    });
}

/** A text input for a field. Its ref goes on the input, so a failed submit focuses the first wrong field. */
function textInput(autoComplete: string, type = 'text', placeholder?: string) {
  return function TextInput(props: FieldProps) {
    return <Input type={type} autoComplete={autoComplete} placeholder={placeholder} {...props} />;
  };
}

const OPTIONAL_FIELDS = new Set<keyof BillingDetails>(['addressLine2', 'state', 'vatNumber']);

interface BillingDetailsFieldsProps {
  form: UseFormReturn<BillingDetails>;
  /** Labels to use instead of the Billing page's own. */
  labels?: Partial<Record<keyof BillingDetails, string>>;
  /**
   * Given, the optional fields carry this word and the required ones no
   * mark; otherwise the required ones carry a red *.
   */
  optionalLabel?: string;
  className?: string;
  /** For a private person: their own name instead of a company's, and no VAT number. */
  personal?: boolean;
}

/**
 * The billing details as form fields, for a form that wraps them in `Form`:
 * the billing details dialog and the trial screen. Two or three to a row once
 * there is room (24rem); below that one, with postal code and city side by side.
 */
export function BillingDetailsFields({
  form,
  labels,
  optionalLabel,
  className,
  personal = false,
}: Readonly<BillingDetailsFieldsProps>) {
  const { t } = useI18n();
  const ts = t.settings.billing;
  const gs = t.settings.generalSettings;
  const country = form.watch('country');

  const text: Record<keyof BillingDetails, string> = {
    email: ts.billingEmail,
    company: personal ? ts.trialGate.fieldName : ts.companyName,
    addressLine1: ts.addressLine1,
    addressLine2: ts.addressLine2,
    country: ts.country,
    city: gs.city,
    postalCode: gs.postalCode,
    state: ts.state,
    vatNumber: ts.vatNumber,
    ...labels,
  };

  const label = (name: keyof BillingDetails): ReactNode => {
    const optional = OPTIONAL_FIELDS.has(name);
    if (optionalLabel) {
      return (
        <>
          {text[name]}
          {optional ? <span className="font-normal text-muted-foreground">{optionalLabel}</span> : null}
        </>
      );
    }
    return (
      <>
        {text[name]}
        {optional ? null : <span className="text-destructive">*</span>}
      </>
    );
  };

  const field = (name: keyof BillingDetails, span: string, input: (props: FieldProps) => ReactNode) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field: props }) => (
        <FormItem className={span}>
          <FormLabel>{label(name)}</FormLabel>
          <FormControl>{input(props)}</FormControl>
          <FormMessage />
        </FormItem>
      )}
    />
  );

  return (
    <div className={cn('@container', className)}>
      {/* Six tracks: narrow, only postal code and city share a row; from 24rem two
          or three fields do. */}
      <div className="grid grid-cols-6 gap-x-4 gap-y-3">
        {field('company', 'col-span-6 @sm:col-span-3', textInput(personal ? 'name' : 'organization'))}
        {field('email', 'col-span-6 @sm:col-span-3', textInput('email', 'email', 'email@example.com'))}
        {field('addressLine1', 'col-span-6 @sm:col-span-3', textInput('address-line1'))}
        {field('addressLine2', 'col-span-6 @sm:col-span-3', textInput('address-line2'))}
        {field('postalCode', 'col-span-3 @sm:col-span-2', textInput('postal-code'))}
        {field('city', 'col-span-3 @sm:col-span-2', textInput('address-level2'))}
        {field('state', 'col-span-6 @sm:col-span-2', textInput('address-level1'))}
        {field('country', 'col-span-6 @sm:col-span-3', (props) => (
          <CountrySelect
            value={props.value}
            onChange={(code) => props.onChange(code)}
            onBlur={props.onBlur}
            placeholder={gs.selectCountry}
          />
        ))}
        {personal
          ? null
          : field(
              'vatNumber',
              'col-span-6 @sm:col-span-3',
              textInput('off', 'text', vatPlaceholderForCountry(country)),
            )}
      </div>
    </div>
  );
}
