/**
 * Create or edit one of the workspace's WeldPass item templates (ADR
 * PASS-012): a name, an icon, the item type it makes, and the fields an item
 * starts with, without values.
 */

import { useId, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { z } from 'zod';
import { isApiError } from '@weldsuite/api-client';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@weldsuite/ui/components/form';
import { Input } from '@weldsuite/ui/components/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import type {
  WeldPassItemType,
  WeldPassTemplateField,
} from '@weldsuite/app-api-client/domains/weldpass-passwords';
import {
  MAX_CUSTOM_FIELDS,
  MAX_CUSTOM_FIELD_LABEL,
  MAX_TEMPLATE_NAME,
  customFieldKindOf,
  weldpassCustomFieldKindSchema,
  weldpassItemTypeSchema,
} from '@weldsuite/app-api-client/schemas/weldpass-passwords';
import {
  WELDPASS_TEMPLATE_ICONS,
  type CustomFieldFormValue,
} from '@weldsuite/app-api-client/schemas/weldpass-templates';
import {
  useCreateWeldPassTemplate,
  useUpdateWeldPassTemplate,
} from '@/hooks/queries/use-weldpass-passwords-queries';
import { useI18n } from '@/lib/i18n/provider';
import { errorMessage } from '@/app/weldpass/components/shared';
import { CustomFieldsEditor } from '@/app/weldpass/passwords/components/custom-fields-editor';
import { ItemIcon } from '@/app/weldpass/passwords/components/item-type-icon';
import { usePasswordsT } from '@/app/weldpass/passwords/lib/use-passwords-t';

const TYPES: WeldPassItemType[] = ['login', 'note', 'card'];
/** Radix Select can't take an empty value, so "the type's icon" has a name of its own. */
const DEFAULT_ICON = '__type__';

/** What the form starts from: an existing template, a copy of one, or nothing. */
export interface TemplateDraft {
  name: string;
  icon: string | null;
  type: WeldPassItemType;
  fields: readonly Pick<WeldPassTemplateField, 'id' | 'label' | 'kind'>[];
}

interface TemplateFormValues {
  name: string;
  icon: string | null;
  type: WeldPassItemType;
  fields: CustomFieldFormValue[];
}

export function TemplateFormDialog({
  templateId,
  draft,
  onClose,
  onSaved,
}: Readonly<{
  /** Present when editing. */
  templateId?: string;
  draft?: TemplateDraft;
  onClose: () => void;
  onSaved: () => void;
}>) {
  const { t } = useI18n();
  const tt = t.settings.weldpass.templates;
  const tp = usePasswordsT();
  const createTemplate = useCreateWeldPassTemplate();
  const updateTemplate = useUpdateWeldPassTemplate();
  const [failure, setFailure] = useState<string | null>(null);
  const fieldsHeadingId = useId();

  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, tt.form.nameRequired).max(MAX_TEMPLATE_NAME),
        icon: z.string().nullable(),
        type: weldpassItemTypeSchema,
        fields: z
          .array(
            z.object({
              id: z.string().min(1),
              label: z
                .string()
                .trim()
                .min(1, tp('customFields.labelRequired'))
                .max(MAX_CUSTOM_FIELD_LABEL),
              kind: weldpassCustomFieldKindSchema,
              value: z.string(),
            }),
          )
          .max(MAX_CUSTOM_FIELDS),
      }),
    // `tp` is rebuilt on every render and only closes over the locale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tt],
  );

  const form = useForm<TemplateFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: draft?.name ?? '',
      icon: draft?.icon ?? null,
      type: draft?.type ?? 'note',
      fields: (draft?.fields ?? []).map((field) => ({
        id: field.id,
        label: field.label,
        kind: customFieldKindOf(field.kind),
        value: '',
      })),
    },
  });

  const editing = Boolean(templateId);
  const pending = createTemplate.isPending || updateTemplate.isPending;
  const type = form.watch('type');
  const fields = form.watch('fields');

  async function onSubmit(values: TemplateFormValues) {
    setFailure(null);
    const body = {
      name: values.name.trim(),
      icon: values.icon,
      type: values.type,
      fields: values.fields.map((field) => ({
        id: field.id,
        label: field.label.trim(),
        kind: field.kind,
      })),
    };
    try {
      if (templateId) {
        await updateTemplate.mutateAsync({ templateId, template: body });
      } else {
        await createTemplate.mutateAsync(body);
      }
      onSaved();
    } catch (err) {
      if (isApiError(err) && err.status === 409) {
        form.setError('name', { message: tt.form.nameTaken }, { shouldFocus: true });
        return;
      }
      setFailure(errorMessage(err, tt.saveFailed));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editing
              ? tt.form.editTitle.replace('{name}', draft?.name ?? '')
              : tt.form.createTitle}
          </DialogTitle>
          <DialogDescription>{tt.form.description}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <ErrorBanner error={failure} onDismiss={() => setFailure(null)} />

            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{tt.form.name}</FormLabel>
                  <FormControl>
                    <Input autoFocus autoComplete="off" maxLength={MAX_TEMPLATE_NAME} {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="type"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tt.form.type}</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {TYPES.map((option) => (
                          <SelectItem key={option} value={option}>
                            <span className="flex items-center gap-2">
                              <ItemIcon type={option} className="text-muted-foreground" />
                              {tp(`types.${option}`)}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="icon"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{tt.form.icon}</FormLabel>
                    <Select
                      value={field.value ?? DEFAULT_ICON}
                      onValueChange={(value) => field.onChange(value === DEFAULT_ICON ? null : value)}
                    >
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value={DEFAULT_ICON}>
                          <span className="flex items-center gap-2">
                            <ItemIcon type={type} className="text-muted-foreground" />
                            {tt.form.iconDefault}
                          </span>
                        </SelectItem>
                        {WELDPASS_TEMPLATE_ICONS.map((icon) => (
                          <SelectItem key={icon} value={icon}>
                            <span className="flex items-center gap-2">
                              <ItemIcon type={type} icon={icon} className="text-muted-foreground" />
                              {(tt.icons as Record<string, string>)[icon] ?? icon}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            <section aria-labelledby={fieldsHeadingId} className="space-y-2">
              <div className="space-y-0.5">
                <h3 id={fieldsHeadingId} className="text-sm font-medium">
                  {tt.form.fields}
                </h3>
                <p className="text-xs text-muted-foreground">{tt.form.fieldsHint}</p>
              </div>
              <CustomFieldsEditor
                fields={fields}
                withValues={false}
                onChange={(next) =>
                  form.setValue('fields', next, {
                    shouldDirty: true,
                    shouldValidate: form.formState.isSubmitted,
                  })
                }
                errors={(index) => {
                  const message = form.formState.errors.fields?.[index]?.label?.message;
                  return message ? { label: message } : undefined;
                }}
              />
            </section>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                {tp('common.cancel')}
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                {tp('common.save')}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
