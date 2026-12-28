/**
 * The calendar fields WeldDesk shows twice: a policy's own hours in the SLA
 * policy editor and the helpdesk's business hours in Settings → Apps →
 * WeldDesk. A timezone, opening hours per weekday and holidays, in the shape
 * the SLA engine reads (`sla-policies/sla-form.ts`).
 */

import { useMemo } from 'react';
import { useFieldArray, useWatch, type UseFormReturn } from 'react-hook-form';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { FormControl, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { Input } from '@weldsuite/ui/components/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { getTranslations } from '@/lib/i18n';
import { SLA_WEEKDAYS, timezoneOptions, type HoursFormValues, type SlaWeekday } from './sla-policies/sla-form';

/** The strings of the calendar fields: `helpdesk.slaPolicies.hours`. */
export type BusinessHoursStrings = ReturnType<typeof getTranslations<'helpdesk'>>['slaPolicies']['hours'];

interface BusinessHoursFieldsProps {
  /** Any form whose values carry `timezone`, `days` and `holidays`. */
  form: UseFormReturn<HoursFormValues>;
  t: BusinessHoursStrings;
  disabled?: boolean;
}

export function BusinessHoursFields({ form, t, disabled }: Readonly<BusinessHoursFieldsProps>) {
  const timezone = useWatch({ control: form.control, name: 'timezone' });
  const zones = useMemo(() => timezoneOptions(timezone), [timezone]);
  const holidays = useFieldArray({ control: form.control, name: 'holidays' });
  const daysError = (form.formState.errors.days as { message?: string } | undefined)?.message;

  return (
    <div className="space-y-4">
      <FormField
        control={form.control}
        name="timezone"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t.timezone}</FormLabel>
            <Select value={field.value} onValueChange={field.onChange} disabled={disabled}>
              <FormControl>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormControl>
              <SelectContent className="max-h-72">
                {zones.map((zone) => (
                  <SelectItem key={zone} value={zone}>
                    {zone}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FormMessage />
          </FormItem>
        )}
      />

      <div className="space-y-2">
        {SLA_WEEKDAYS.map((day) => (
          <DayRow key={day} day={day} form={form} t={t} disabled={disabled} />
        ))}
        {daysError && <p className="text-sm text-destructive">{daysError}</p>}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">{t.holidays.title}</p>
        <p className="text-xs text-muted-foreground">{t.holidays.description}</p>
        {holidays.fields.map((row, index) => (
          <div key={row.id} className="grid gap-2 sm:grid-cols-[10rem_1fr_auto_auto]" data-testid="sla-holiday-row">
            <FormField
              control={form.control}
              name={`holidays.${index}.date`}
              render={({ field }) => (
                <FormItem className="space-y-0">
                  <FormControl>
                    <Input type="date" aria-label={t.holidays.date} disabled={disabled} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name={`holidays.${index}.name`}
              render={({ field }) => (
                <FormItem className="space-y-0">
                  <FormControl>
                    <Input placeholder={t.holidays.name} aria-label={t.holidays.name} disabled={disabled} {...field} />
                  </FormControl>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name={`holidays.${index}.isRecurring`}
              render={({ field }) => (
                <FormItem className="flex items-center gap-2 space-y-0">
                  <FormControl>
                    <Checkbox
                      checked={field.value}
                      onCheckedChange={(v) => field.onChange(v === true)}
                      disabled={disabled}
                    />
                  </FormControl>
                  <FormLabel className="text-sm font-normal">{t.holidays.recurring}</FormLabel>
                </FormItem>
              )}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              disabled={disabled}
              onClick={() => holidays.remove(index)}
              aria-label={t.holidays.remove}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => holidays.append({ date: '', name: '', isRecurring: false })}
        >
          <Plus className="mr-1.5 h-4 w-4" />
          {t.holidays.add}
        </Button>
      </div>
    </div>
  );
}

function DayRow({
  day,
  form,
  t,
  disabled,
}: Readonly<{ day: SlaWeekday; form: UseFormReturn<HoursFormValues>; t: BusinessHoursStrings; disabled?: boolean }>) {
  const isOpen = useWatch({ control: form.control, name: `days.${day}.isOpen` });
  const closeError = (
    form.formState.errors.days as Record<string, { closeTime?: { message?: string } } | undefined> | undefined
  )?.[day]?.closeTime?.message;
  return (
    <div className="space-y-1">
      <div className="grid min-h-9 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 sm:grid-cols-[7rem_auto_1fr]">
        <span className="text-sm">{t.weekdays[day]}</span>
        <FormField
          control={form.control}
          name={`days.${day}.isOpen`}
          render={({ field }) => (
            <FormControl>
              <Switch
                checked={field.value}
                onCheckedChange={field.onChange}
                disabled={disabled}
                aria-label={t.weekdays[day]}
              />
            </FormControl>
          )}
        />
        {/* On a phone the times go under the day, side by side and never wider than the row. */}
        {isOpen ? (
          <div className="col-span-2 flex min-w-0 items-center gap-2 sm:col-span-1">
            <FormField
              control={form.control}
              name={`days.${day}.openTime`}
              render={({ field }) => (
                <FormControl>
                  <Input
                    type="time"
                    className="min-w-0 flex-1 sm:w-28 sm:flex-none"
                    disabled={disabled}
                    aria-label={`${t.weekdays[day]}: ${t.from}`}
                    {...field}
                  />
                </FormControl>
              )}
            />
            {/* Each field's own label says Opens or Closes. */}
            <span aria-hidden="true" className="text-sm text-muted-foreground">
              –
            </span>
            <FormField
              control={form.control}
              name={`days.${day}.closeTime`}
              render={({ field }) => (
                <FormControl>
                  <Input
                    type="time"
                    className="min-w-0 flex-1 sm:w-28 sm:flex-none"
                    disabled={disabled}
                    aria-label={`${t.weekdays[day]}: ${t.to}`}
                    {...field}
                  />
                </FormControl>
              )}
            />
          </div>
        ) : (
          <span className="col-span-2 text-sm text-muted-foreground sm:col-span-1">{t.closed}</span>
        )}
      </div>
      {closeError && <p className="text-xs text-destructive">{closeError}</p>}
    </div>
  );
}
