/** WeldHR settings — the form of one custom field of employees. */

import { useId, useState } from 'react';
import { Controller, useFieldArray, useForm, type Control } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, Plus, Trash2 } from 'lucide-react';
import { z } from 'zod';
import type { HrCustomField } from '@weldsuite/app-api-client/domains/weldhr';
import { slugifyCustomFieldName } from '@weldsuite/app-api-client/schemas/custom-fields';
import {
  HR_CUSTOM_FIELD_TYPES,
  hrCustomFieldAccessSchema,
  hrCustomFieldLevelSchema,
  hrCustomFieldTypeSchema,
  type HrCustomFieldAccess,
  type HrCustomFieldLevel,
  type HrCustomFieldType,
} from '@weldsuite/app-api-client/schemas/weldhr';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { useCreateHrCustomField, useUpdateHrCustomField } from '@/hooks/queries/use-weldhr-queries';
import { errorMessage } from '../../components/shared';

type Translate = ReturnType<typeof useTranslations>;

const HR_ONLY: HrCustomFieldAccess = { manager: 'none', employee: 'none', others: 'none' };
const AUDIENCES = [
  { key: 'manager', label: 'weldhr.customFields.settings.accessManager' },
  { key: 'employee', label: 'weldhr.customFields.settings.accessEmployee' },
  { key: 'others', label: 'weldhr.customFields.settings.accessOthers' },
] as const satisfies readonly { key: keyof HrCustomFieldAccess; label: string }[];
const DEFAULT_CURRENCY = 'EUR';
const DEFAULT_STARS = 5;
const MAX_STARS = 10;

function hasOptions(type: HrCustomFieldType): boolean {
  return type === 'single_select' || type === 'multi_select';
}

function formSchema(t: Translate) {
  const number = z.string().trim().refine((text) => text === '' || Number.isFinite(Number(text)), {
    message: t('weldhr.customFields.values.numberInvalid'),
  });
  return z
    .object({
      name: z.string().trim().min(1, t('weldhr.customFields.settings.nameRequired')).max(100),
      fieldType: hrCustomFieldTypeSchema,
      description: z.string().trim().max(500),
      group: z.string().trim().max(100),
      required: z.boolean(),
      /** `value` is what employees have stored; empty for an option that is new. */
      options: z.array(z.object({ label: z.string().trim().max(200), value: z.string(), color: z.string().optional() })),
      min: number,
      max: number,
      currency: z.string().trim().max(3),
      maxRating: number,
      access: hrCustomFieldAccessSchema,
    })
    .superRefine((field, ctx) => {
      const issue = (path: (string | number)[], key: string) =>
        ctx.addIssue({ code: 'custom', path, message: t(`weldhr.customFields.settings.${key}`) });
      if (field.fieldType === 'number' && field.min !== '' && field.max !== '' && Number(field.min) > Number(field.max)) {
        issue(['max'], 'minAboveMax');
      }
      if (!hasOptions(field.fieldType)) return;
      if (field.options.length === 0) issue(['options'], 'optionsRequired');
      const seen = new Set<string>();
      field.options.forEach((option, index) => {
        const label = option.label.toLocaleLowerCase();
        if (label === '') issue(['options', index, 'label'], 'optionRequired');
        else if (seen.has(label)) issue(['options', index, 'label'], 'optionTaken');
        seen.add(label);
      });
    });
}

type FormValues = z.infer<ReturnType<typeof formSchema>>;

/** `base`, or `base_2`, `base_3`, … when it is taken. */
function unique(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  let number = 2;
  while (taken.has(`${base}_${number}`)) number += 1;
  return `${base}_${number}`;
}

/** Options with the value they are stored under: what they had, else one made from the label. */
export function withValues<T extends { label: string; value: string }>(options: readonly T[]): T[] {
  const taken = new Set(options.map((option) => option.value).filter(Boolean));
  return options.map((option) => {
    if (option.value) return option;
    const value = unique(slugifyCustomFieldName(option.label) || 'option', taken);
    taken.add(value);
    return { ...option, value };
  });
}

/** A new field's slug: from its name, and not one that a field already has. */
export function slugFor(name: string, fields: readonly Pick<HrCustomField, 'slug'>[]): string {
  // Room for a number behind it (100 characters at most).
  return unique(slugifyCustomFieldName(name).slice(0, 90) || 'field', new Set(fields.map((field) => field.slug)));
}

function toNumber(text: string): number | null {
  return text === '' ? null : Number(text);
}

/** The settings of the type; the ones of other types stay out. */
function configOf(values: FormValues) {
  switch (values.fieldType) {
    case 'number':
      return { min: toNumber(values.min), max: toNumber(values.max) };
    case 'currency':
      return { currency: values.currency.toUpperCase() || DEFAULT_CURRENCY };
    case 'rating':
      return { maxRating: Math.min(MAX_STARS, Math.max(1, Math.round(toNumber(values.maxRating) ?? DEFAULT_STARS))) };
    default:
      return {};
  }
}

function payloadOf(values: FormValues) {
  return {
    name: values.name,
    description: values.description || null,
    group: values.group || null,
    required: values.required,
    config: configOf(values),
    access: values.access,
    ...(hasOptions(values.fieldType) ? { options: withValues(values.options) } : {}),
  };
}

/** Empty for a field to make; every field, so that its slug is new. */
export function CustomFieldDialog({
  field,
  fields,
  onClose,
}: Readonly<{ field: HrCustomField | null; fields: readonly HrCustomField[]; onClose: () => void }>) {
  const t = useTranslations();
  const id = useId();
  const createField = useCreateHrCustomField();
  const updateField = useUpdateHrCustomField();
  const [failure, setFailure] = useState<string | null>(null);
  const pending = createField.isPending || updateField.isPending;

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema(t)),
    defaultValues: {
      name: field?.name ?? '',
      fieldType: field?.fieldType ?? 'text',
      description: field?.description ?? '',
      group: field?.group ?? '',
      required: field?.required ?? false,
      options: field?.options ?? [],
      min: field?.config.min?.toString() ?? '',
      max: field?.config.max?.toString() ?? '',
      currency: field?.config.currency ?? DEFAULT_CURRENCY,
      maxRating: String(field?.config.maxRating ?? DEFAULT_STARS),
      access: field?.access ?? HR_ONLY,
    },
  });
  const { errors } = form.formState;
  const fieldType = form.watch('fieldType');
  const sections = [...new Set(fields.map((other) => other.group).filter((group) => group !== null))];

  async function submit(values: FormValues) {
    setFailure(null);
    const payload = payloadOf(values);
    try {
      if (field) await updateField.mutateAsync({ id: field.id, ...payload });
      else await createField.mutateAsync({ ...payload, fieldType: values.fieldType, slug: slugFor(values.name, fields) });
      onClose();
    } catch (err) {
      setFailure(errorMessage(err, t('weldhr.common.saveFailed')));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader className="mb-2">
          <DialogTitle>{t(`weldhr.customFields.settings.${field ? 'editTitle' : 'addTitle'}`)}</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" noValidate onSubmit={(event) => void form.handleSubmit(submit)(event)}>
          <ErrorBanner error={failure} />

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-name`}>{t('weldhr.customFields.settings.name')}</Label>
            <Input
              id={`${id}-name`}
              autoFocus
              maxLength={100}
              placeholder={t('weldhr.customFields.settings.namePlaceholder')}
              aria-invalid={Boolean(errors.name)}
              aria-describedby={errors.name && `${id}-name-error`}
              {...form.register('name')}
            />
            <FieldError id={`${id}-name-error`} message={errors.name?.message} />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-type`}>{t('weldhr.customFields.settings.type')}</Label>
            <Controller
              control={form.control}
              name="fieldType"
              render={({ field: input }) => (
                <Select
                  value={input.value}
                  disabled={field !== null}
                  onValueChange={(next) => {
                    const type = hrCustomFieldTypeSchema.parse(next);
                    input.onChange(type);
                    // A dropdown starts with a line to type in.
                    if (hasOptions(type) && form.getValues('options').length === 0) form.setValue('options', [{ label: '', value: '' }]);
                  }}
                >
                  <SelectTrigger id={`${id}-type`} className="w-full" aria-describedby={field ? `${id}-type-hint` : undefined}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {HR_CUSTOM_FIELD_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {t(`weldhr.customFields.types.${type}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {field && <Hint id={`${id}-type-hint`}>{t('weldhr.customFields.settings.typeFixed')}</Hint>}
          </div>

          {hasOptions(fieldType) && <OptionsEditor control={form.control} errors={errors.options} register={form.register} />}

          {fieldType === 'number' && (
            <div className="grid grid-cols-2 gap-3">
              {(['min', 'max'] as const).map((bound) => (
                <div key={bound} className="space-y-1.5">
                  <Label htmlFor={`${id}-${bound}`}>{t(`weldhr.customFields.settings.${bound}`)}</Label>
                  <Input
                    id={`${id}-${bound}`}
                    type="number"
                    step="any"
                    aria-invalid={Boolean(errors[bound])}
                    aria-describedby={errors[bound] && `${id}-${bound}-error`}
                    {...form.register(bound)}
                  />
                  <FieldError id={`${id}-${bound}-error`} message={errors[bound]?.message} />
                </div>
              ))}
            </div>
          )}
          {fieldType === 'currency' && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-currency`}>{t('weldhr.customFields.settings.currency')}</Label>
              <Input id={`${id}-currency`} maxLength={3} className="w-24 uppercase" {...form.register('currency')} />
            </div>
          )}
          {fieldType === 'rating' && (
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-stars`}>{t('weldhr.customFields.settings.maxRating')}</Label>
              <Input id={`${id}-stars`} type="number" min={1} max={MAX_STARS} className="w-24" {...form.register('maxRating')} />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-section`}>{t('weldhr.customFields.settings.section')}</Label>
            <Input
              id={`${id}-section`}
              list={`${id}-sections`}
              autoComplete="off"
              maxLength={100}
              placeholder={t('weldhr.customFields.settings.sectionPlaceholder')}
              aria-describedby={`${id}-section-hint`}
              {...form.register('group')}
            />
            <datalist id={`${id}-sections`}>
              {sections.map((section) => (
                <option key={section} value={section} />
              ))}
            </datalist>
            <Hint id={`${id}-section-hint`}>{t('weldhr.customFields.settings.sectionHint')}</Hint>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={`${id}-help`}>{t('weldhr.customFields.settings.helpText')}</Label>
            <Input id={`${id}-help`} maxLength={500} aria-describedby={`${id}-help-hint`} {...form.register('description')} />
            <Hint id={`${id}-help-hint`}>{t('weldhr.customFields.settings.helpTextHint')}</Hint>
          </div>

          <div className="flex items-start justify-between gap-4 rounded-md border p-3">
            <div className="space-y-1">
              <Label htmlFor={`${id}-required`}>{t('weldhr.customFields.settings.required')}</Label>
              <Hint id={`${id}-required-hint`}>{t('weldhr.customFields.settings.requiredHint')}</Hint>
            </div>
            <Controller
              control={form.control}
              name="required"
              render={({ field: input }) => (
                <Switch
                  id={`${id}-required`}
                  aria-describedby={`${id}-required-hint`}
                  checked={input.value}
                  onCheckedChange={input.onChange}
                />
              )}
            />
          </div>

          <AccessEditor control={form.control} />

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {t('weldhr.common.cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />}
              {t('weldhr.common.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Hint({ id, children }: Readonly<{ id?: string; children: string }>) {
  return (
    <p id={id} className="text-xs text-muted-foreground">
      {children}
    </p>
  );
}

function FieldError({ id, message }: Readonly<{ id: string; message: string | undefined }>) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-xs text-destructive">
      {message}
    </p>
  );
}

type FormApi = ReturnType<typeof useForm<FormValues>>;

function OptionsEditor({
  control,
  register,
  errors,
}: Readonly<{ control: Control<FormValues>; register: FormApi['register']; errors: FormApi['formState']['errors']['options'] }>) {
  const t = useTranslations();
  const id = useId();
  const options = useFieldArray({ control, name: 'options' });
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-sm font-medium">{t('weldhr.customFields.settings.options')}</legend>
      {options.fields.map((option, index) => {
        const problem = errors?.[index]?.label?.message;
        return (
          <div key={option.id}>
            <div className="flex items-center gap-2">
              <Input
                maxLength={200}
                aria-label={t('weldhr.customFields.settings.optionLabel', { number: index + 1 })}
                placeholder={t('weldhr.customFields.settings.optionLabel', { number: index + 1 })}
                aria-invalid={Boolean(problem)}
                aria-describedby={problem && `${id}-${index}-error`}
                onKeyDown={(event) => {
                  // Enter goes on to the next option instead of saving a half-filled list.
                  if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  options.insert(index + 1, { label: '', value: '' });
                }}
                {...register(`options.${index}.label`)}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={t('weldhr.customFields.settings.removeOption', { number: index + 1 })}
                onClick={() => options.remove(index)}
              >
                <Trash2 />
              </Button>
            </div>
            <FieldError id={`${id}-${index}-error`} message={problem} />
          </div>
        );
      })}
      <FieldError id={`${id}-error`} message={errors?.root?.message ?? errors?.message} />
      <Button type="button" variant="outline" size="sm" onClick={() => options.append({ label: '', value: '' })}>
        <Plus />
        {t('weldhr.customFields.settings.addOption')}
      </Button>
    </fieldset>
  );
}

function AccessEditor({ control }: Readonly<{ control: Control<FormValues> }>) {
  const t = useTranslations();
  const id = useId();
  return (
    <fieldset className="space-y-3 rounded-md border p-3 pt-1 [&>p:first-of-type]:mt-0" aria-describedby={`${id}-hr`}>
      <legend className="px-1 text-sm font-medium">{t('weldhr.customFields.settings.accessTitle')}</legend>
      <Hint id={`${id}-hr`}>{t('weldhr.customFields.settings.accessHr')}</Hint>
      {AUDIENCES.map(({ key, label }) => (
        <div key={key} className="flex items-center justify-between gap-3">
          <Label htmlFor={`${id}-${key}`} className="min-w-0 font-normal leading-snug">
            {t(label)}
          </Label>
          <Controller
            control={control}
            name={`access.${key}`}
            render={({ field: input }) => (
              <Select value={input.value} onValueChange={(next: HrCustomFieldLevel) => input.onChange(next)}>
                <SelectTrigger id={`${id}-${key}`} className="w-44 shrink-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {hrCustomFieldLevelSchema.options.map((level) => (
                    <SelectItem key={level} value={level}>
                      {t(`weldhr.customFields.settings.levels.${level}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </div>
      ))}
      <Hint>{t('weldhr.customFields.settings.sensitiveHint')}</Hint>
    </fieldset>
  );
}
