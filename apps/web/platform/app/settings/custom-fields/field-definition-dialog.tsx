
import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { useForm, useFieldArray, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Plus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FIELD_TYPES, getEntityTypeConfig, getEntityTypeLabel, getFieldTypeLabel, ENTITY_TYPES } from './entity-types';
import type { CustomFieldDefinition, UpdateCustomFieldData } from '@/lib/api/domains/settings';
import { hasUsableSelectOptions, slugifyCustomFieldName } from '@weldsuite/app-api-client/schemas/custom-fields';
import { isApiError } from '@weldsuite/api-client';

type ValidationMessages = ReturnType<typeof useI18n>['t']['settings']['customFields']['validation'];

export function buildFieldSchema(v: ValidationMessages) {
  const selectOptionSchema = z.object({
    label: z.string().trim().min(1, v.optionLabelRequired),
    value: z.string().trim().min(1, v.optionValueRequired),
    color: z.string().optional(),
  });

  return z
    .object({
      name: z.string().min(1, v.nameRequired).max(100),
      slug: z.string().min(1, v.slugRequired).max(100).regex(/^[a-z0-9_]+$/, v.slugFormat),
      description: z.string().max(500).optional(),
      fieldType: z.string().min(1, v.fieldTypeRequired),
      required: z.boolean().optional(),
      group: z.string().max(100).optional(),
      options: z.array(selectOptionSchema).optional(),
      config: z.object({
        min: z.number().optional(),
        max: z.number().optional(),
        step: z.number().optional(),
        currency: z.string().optional(),
        maxRating: z.number().optional(),
        entityType: z.string().optional(),
      }).optional(),
    })
    // A select field without options can never hold a value (TASK-1049); the
    // API refuses it too.
    .superRefine((data, ctx) => {
      if (!hasUsableSelectOptions(data.fieldType, data.options)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['options'], message: v.optionsRequired });
      }
    });
}

type FieldFormValues = z.infer<ReturnType<typeof buildFieldSchema>>;

/**
 * An optional number input: empty is "not set". `valueAsNumber` turned an empty
 * box into NaN, which failed validation with no message shown, so Save only
 * moved focus from box to box (TASK-1463).
 */
const optionalNumber = {
  setValueAs: (value: unknown) => (value === '' || value == null ? undefined : Number(value)),
};

interface FieldDefinitionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Default object type — also the fixed type when editing. */
  entityType: string;
  field: CustomFieldDefinition | null;
  /**
   * Persist the field. May return a promise: when it rejects with a 409 (slug
   * already taken) the dialog shows that on the Slug field; any other failure
   * is the caller's to report.
   */
  onSubmit: (data: UpdateCustomFieldData & { slug?: string; entityType?: string }) => void | Promise<void>;
  isPending: boolean;
  /** When creating, let the user choose the object type (the "All" view). */
  selectableEntity?: boolean;
}

export function FieldDefinitionDialog({
  open,
  onOpenChange,
  entityType,
  field,
  onSubmit,
  isPending,
  selectableEntity = false,
}: Readonly<FieldDefinitionDialogProps>) {
  const { t } = useI18n();
  const ts = t.settings.customFields;
  const isEditing = field !== null && field.id !== '';
  // The object type the field targets. Fixed when editing; user-selectable when
  // creating from the "All" view.
  const [selectedType, setSelectedType] = useState<string>(entityType);
  const showEntityPicker = selectableEntity && !isEditing;
  let submitLabel = ts.createField;
  if (isPending) {
    submitLabel = t.settings.actions.saving;
  } else if (isEditing) {
    submitLabel = ts.updateField;
  }

  const fieldSchema = useMemo(() => buildFieldSchema(ts.validation), [ts.validation]);
  const form = useForm<FieldFormValues>({
    resolver: zodResolver(fieldSchema),
    defaultValues: {
      name: '',
      slug: '',
      description: '',
      fieldType: 'text',
      required: false,
      group: '',
      options: [],
      config: {},
    },
  });

  const { fields: optionFields, append: appendOption, remove: removeOption } = useFieldArray({
    control: form.control,
    name: 'options',
  });

  const watchFieldType = form.watch('fieldType');
  const watchName = form.watch('name');

  // Auto-generate slug from name when creating
  useEffect(() => {
    if (!isEditing && watchName) {
      const slug = slugifyCustomFieldName(watchName);
      form.setValue('slug', slug, { shouldValidate: false });
      // A "Slug is required" from an earlier Save no longer applies once it fills in.
      if (slug) form.clearErrors('slug');
    }
  }, [watchName, isEditing, form]);

  // Reset form when field changes
  useEffect(() => {
    if (open) {
      setSelectedType(field?.entityType ?? entityType);
      if (field) {
        form.reset({
          name: field.name,
          slug: field.slug,
          description: field.description || '',
          fieldType: field.fieldType,
          required: field.required ?? false,
          group: field.group || '',
          options: field.options || [],
          config: (field.config as FieldFormValues['config']) || {},
        });
      } else {
        form.reset({
          name: '',
          slug: '',
          description: '',
          fieldType: 'text',
          required: false,
          group: '',
          options: [],
          config: {},
        });
      }
    }
  }, [open, field, form, entityType]);

  const showOptionsEditor = watchFieldType === 'single_select' || watchFieldType === 'multi_select';
  // A select field needs at least one option before it can be saved.
  const missingOptions = showOptionsEditor && optionFields.length === 0;
  // zodResolver files the "needs an option" issue (path ['options']) here.
  const optionsError = form.formState.errors.options?.message;
  const showNumberConfig = watchFieldType === 'number';
  const showCurrencyConfig = watchFieldType === 'currency';
  const showRatingConfig = watchFieldType === 'rating';
  const showEntityRefConfig = watchFieldType === 'entity_ref';

  const handleSubmit = form.handleSubmit(async (data) => {
    const submitData: UpdateCustomFieldData & { slug?: string; entityType?: string } = {
      name: data.name,
      description: data.description || undefined,
      fieldType: data.fieldType,
      required: data.required,
      group: data.group || undefined,
    };

    if (!isEditing) {
      submitData.slug = data.slug;
      submitData.entityType = selectedType;
    }

    if (showOptionsEditor && data.options && data.options.length > 0) {
      submitData.options = data.options;
    }

    if (data.config && Object.keys(data.config).some(k => data.config?.[k as keyof typeof data.config] !== undefined)) {
      submitData.config = data.config as Record<string, unknown>;
    }

    try {
      await onSubmit(submitData);
    } catch (err) {
      // The API answers 409 when the slug is already used on this object type.
      if (!isEditing && isApiError(err) && err.status === 409) {
        form.setError('slug', { type: 'server', message: ts.validation.slugTaken }, { shouldFocus: true });
      }
    }
  });

  const entityConfig = getEntityTypeConfig(selectedType);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEditing ? ts.editDialog : ts.addDialog}
          </DialogTitle>
          {!showEntityPicker && entityConfig && (
            <p className="text-muted-foreground font-normal text-sm">
              {ts.forEntity.replace('{entityType}', getEntityTypeLabel(ts, entityConfig.value))}
            </p>
          )}
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-5 mt-2">
          {/* Object type picker (only when creating from the "All" view) */}
          {showEntityPicker && (
            <div className="space-y-1.5">
              <Label>{t.common.labels.object}</Label>
              <div className="flex flex-wrap items-center gap-2">
                {ENTITY_TYPES.map((et) => {
                  const Icon = et.icon;
                  const active = selectedType === et.value;
                  return (
                    <Button
                      key={et.value}
                      type="button"
                      variant="ghost"
                      onClick={() => setSelectedType(et.value)}
                      className={cn(
                        'flex items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors',
                        active
                          ? 'border-primary bg-primary/5 text-foreground'
                          : 'border-input text-muted-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      <Icon className="h-4 w-4" />
                      {getEntityTypeLabel(ts, et.value)}
                    </Button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Name */}
          <div className="space-y-1.5">
            <Label htmlFor="name">{ts.fieldName}</Label>
            <Input
              id="name"
              {...form.register('name')}
              placeholder={ts.fieldNamePlaceholder}
            />
            {form.formState.errors.name && (
              <p className="text-xs text-destructive">{form.formState.errors.name.message}</p>
            )}
          </div>

          {/* Slug */}
          <div className="space-y-1.5">
            <Label htmlFor="slug">{ts.fieldSlug}</Label>
            <Input
              id="slug"
              {...form.register('slug')}
              placeholder={ts.fieldSlugPlaceholder}
              disabled={isEditing}
              className={isEditing ? 'opacity-60' : ''}
            />
            {form.formState.errors.slug && (
              <p className="text-xs text-destructive">{form.formState.errors.slug.message}</p>
            )}
            {isEditing && (
              <p className="text-xs text-muted-foreground">{ts.slugImmutable}</p>
            )}
          </div>

          {/* Field Type */}
          <div className="space-y-1.5">
            <Label>{ts.fieldType}</Label>
            <Controller
              control={form.control}
              name="fieldType"
              render={({ field: controllerField }) => {
                const value = controllerField.value || 'text';
                const isKnown = FIELD_TYPES.some((ft) => ft === value);
                return (
                  <Select value={value} onValueChange={controllerField.onChange}>
                    <SelectTrigger>
                      <SelectValue placeholder={ts.selectFieldType} />
                    </SelectTrigger>
                    <SelectContent>
                      {!isKnown && (
                        <SelectItem value={value}>{value}</SelectItem>
                      )}
                      {FIELD_TYPES.map((ft) => (
                        <SelectItem key={ft} value={ft}>
                          {getFieldTypeLabel(ts, ft)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                );
              }}
            />
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <Label htmlFor="description">{ts.fieldDescription}</Label>
            <Textarea
              id="description"
              {...form.register('description')}
              placeholder={ts.fieldDescriptionPlaceholder}
              rows={2}
            />
          </div>

          {/* Required toggle */}
          <div className="flex items-center justify-between">
            <Label htmlFor="required">{ts.required}</Label>
            <Controller
              control={form.control}
              name="required"
              render={({ field: controllerField }) => (
                <Switch
                  id="required"
                  checked={controllerField.value}
                  onCheckedChange={controllerField.onChange}
                />
              )}
            />
          </div>

          {/* Group */}
          <div className="space-y-1.5">
            <Label htmlFor="group">{ts.group}</Label>
            <Input
              id="group"
              {...form.register('group')}
              placeholder={ts.groupPlaceholder}
            />
          </div>

          {/* Options editor for select types */}
          {showOptionsEditor && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>{ts.options}</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => appendOption({ label: '', value: '', color: '' })}
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  {ts.addOption}
                </Button>
              </div>
              {optionFields.length === 0 && (
                <p className="text-xs text-destructive">{ts.noOptions}</p>
              )}
              {optionFields.length > 0 && optionsError && (
                <p className="text-xs text-destructive">{optionsError}</p>
              )}
              {optionFields.map((optField, index) => (
                <div key={optField.id} className="flex items-start gap-2">
                  <div className="flex-1 space-y-1">
                    <Input
                      {...form.register(`options.${index}.label`)}
                      placeholder={ts.label}
                      className="h-8 text-sm"
                      aria-invalid={!!form.formState.errors.options?.[index]?.label}
                    />
                    {form.formState.errors.options?.[index]?.label && (
                      <p className="text-xs text-destructive">{form.formState.errors.options[index]?.label?.message}</p>
                    )}
                  </div>
                  <div className="flex-1 space-y-1">
                    <Input
                      {...form.register(`options.${index}.value`)}
                      placeholder={ts.value}
                      className="h-8 text-sm"
                      aria-invalid={!!form.formState.errors.options?.[index]?.value}
                    />
                    {form.formState.errors.options?.[index]?.value && (
                      <p className="text-xs text-destructive">{form.formState.errors.options[index]?.value?.message}</p>
                    )}
                  </div>
                  <div className="w-16">
                    <Input
                      {...form.register(`options.${index}.color`)}
                      placeholder={ts.color}
                      className="h-8 text-sm"
                      type="color"
                    />
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0"
                    onClick={() => removeOption(index)}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </div>
              ))}
            </div>
          )}

          {/* Number config */}
          {showNumberConfig && (
            <div className="space-y-3">
              <Label>{ts.numberConfig}</Label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{ts.min}</Label>
                  <Input
                    type="number"
                    {...form.register('config.min', optionalNumber)}
                    className="h-8 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{ts.max}</Label>
                  <Input
                    type="number"
                    {...form.register('config.max', optionalNumber)}
                    className="h-8 text-sm"
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{ts.step}</Label>
                  <Input
                    type="number"
                    {...form.register('config.step', optionalNumber)}
                    className="h-8 text-sm"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Currency config */}
          {showCurrencyConfig && (
            <div className="space-y-1.5">
              <Label>{ts.currencyCode}</Label>
              <Input
                {...form.register('config.currency')}
                placeholder={ts.currencyCodePlaceholder}
                className="h-8 text-sm"
              />
            </div>
          )}

          {/* Rating config */}
          {showRatingConfig && (
            <div className="space-y-1.5">
              <Label>{ts.maxRating}</Label>
              <Input
                type="number"
                {...form.register('config.maxRating', optionalNumber)}
                placeholder="5"
                className="h-8 text-sm"
                min={1}
                max={10}
              />
            </div>
          )}

          {/* Entity ref config */}
          {showEntityRefConfig && (
            <div className="space-y-1.5">
              <Label>{ts.targetEntityType}</Label>
              <Input
                {...form.register('config.entityType')}
                placeholder={ts.targetEntityTypePlaceholder}
                className="h-8 text-sm"
              />
            </div>
          )}

          <DialogFooter className="pt-4">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" disabled={isPending || missingOptions || (isEditing && !form.formState.isDirty)}>
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
