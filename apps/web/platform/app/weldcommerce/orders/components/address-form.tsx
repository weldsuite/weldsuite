import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@weldsuite/ui/components/button';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { Input } from '@weldsuite/ui/components/input';
import type { AddressQuestion, AnswerOrderQuestionInput } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { useI18n } from '@/lib/i18n/provider';

type Address = NonNullable<AnswerOrderQuestionInput['address']>;

interface Values {
  address1: string;
  address2: string;
  city: string;
  postalCode: string;
  country: string;
}

const FIELDS = [
  ['address1', 'street-address'],
  ['address2', 'address-line2'],
  ['postalCode', 'postal-code'],
  ['city', 'address-level2'],
  ['country', 'country'],
] as const;

/** The right address, typed by the person who knows it. */
export function AddressForm({ question, onSave }: Readonly<{ question: AddressQuestion; onSave: (address: Address) => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.question;
  const schema = useMemo(
    () =>
      z.object({
        address1: z.string().trim().min(1, copy.addressRequired).max(255),
        address2: z.string().trim().max(255),
        city: z.string().trim().min(1, copy.addressRequired).max(100),
        postalCode: z.string().trim().max(20),
        country: z.string().trim().regex(/^[A-Za-z]{2}$/, copy.addressRequired),
      }),
    [copy.addressRequired],
  );
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      address1: question.address.address1 ?? '',
      address2: question.address.address2 ?? '',
      city: question.address.city ?? '',
      postalCode: question.address.postalCode ?? '',
      country: question.address.country ?? '',
    },
  });
  const submit = form.handleSubmit((values) =>
    onSave({
      address1: values.address1.trim(),
      address2: values.address2.trim() || null,
      city: values.city.trim(),
      postalCode: values.postalCode.trim() || null,
      country: values.country.trim().toUpperCase(),
    }),
  );
  return (
    <Form {...form}>
      <form onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2">
        {FIELDS.map(([name, autoComplete]) => (
          <FormField
            key={name}
            control={form.control}
            name={name}
            render={({ field }) => (
              <FormItem>
                <FormLabel>{copy[name]}</FormLabel>
                <FormControl>
                  <Input {...field} autoComplete={autoComplete} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )}
          />
        ))}
        <div className="sm:col-span-2">
          <Button type="submit" size="sm">
            {copy.saveAddress}
          </Button>
        </div>
      </form>
    </Form>
  );
}
