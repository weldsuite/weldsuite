import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { useAuth } from '@/lib/auth';
import { useCreateCompany, type Company } from '@/hooks/queries/use-companies-queries';
import { useCustomerStatusOptions } from '@/hooks/queries/use-weldcrm-customer-statuses';
import { useTemplatePicker } from '@/app/settings/object-templates/use-template-picker';
import { TemplateFieldsRenderer } from '@/app/settings/object-templates/template-fields-renderer';
import { DialogFooter } from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { CompanyNameInput, type CompanyRegisterFill } from './company-register-lookup';

/** The fields a register pick may fill that the form can also show. */
const FILLABLE_FIELDS = [
  'name',
  'tradingName',
  'registrationNumber',
  'vatNumber',
  'industry',
  'website',
  'employeeCount',
] as const;

/**
 * The payload with what the register filled in for fields the form doesn't
 * show (the address, the founding date, and any field the template hides).
 * A shown field keeps what the user left in it.
 */
export function withRegisterFill(
  payload: Record<string, unknown>,
  fill: CompanyRegisterFill | null,
  visibleSlugs: readonly string[],
): Record<string, unknown> {
  if (!fill) return payload;
  const out = { ...payload };
  const extras: Record<string, unknown> = {
    tradingName: fill.tradingName,
    registrationNumber: fill.registrationNumber,
    vatNumber: fill.vatNumber,
    industry: fill.industry,
    website: fill.website,
    employeeCount: fill.employeeCount,
    foundationDate: fill.foundationDate,
    primaryAddress: fill.primaryAddress,
  };
  for (const [key, value] of Object.entries(extras)) {
    if (value === undefined || visibleSlugs.includes(key) || key in out) continue;
    out[key] = value;
  }
  return out;
}

/**
 * Create-a-Company form body — the `<form>` only, with no surrounding dialog.
 *
 * Rendered both by {@link QuickAddCompanyDialog} (its own modal) and inline as a
 * second "page" of the list add-member picker (Attio-style back navigation).
 * Mount it fresh per use; it derives its initial values from `initialName` and
 * does not reset itself.
 */

function isValidWebsiteValue(raw: string): boolean {
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    return url.hostname.includes('.');
  } catch {
    return false;
  }
}

const schema = z
  .object({
    name: z.string().trim().min(1).max(255),
    email: z.string().email().optional().or(z.literal('')),
    website: z
      .string()
      .optional()
      .or(z.literal(''))
      .refine((v) => !v || isValidWebsiteValue(v)),
    industry: z.string().optional().or(z.literal('')),
    tradingName: z.string().optional().or(z.literal('')),
    registrationNumber: z.string().optional().or(z.literal('')),
    vatNumber: z.string().optional().or(z.literal('')),
    phone: z.string().optional().or(z.literal('')),
    mobile: z.string().optional().or(z.literal('')),
    employeeCount: z
      .string()
      .optional()
      .or(z.literal(''))
      .refine((v) => !v || /^\d+(-\d+)?\+?$/.test(v)),
    ownerId: z.string().optional(),
    accountManagerId: z.string().optional(),
    status: z.string().optional(),
    lifecycleStage: z.string().optional(),
    preferredLanguage: z.string().optional(),
    customFields: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

type FormValues = z.infer<typeof schema>;

interface Props {
  /** Prefill the name field (e.g. from a search term that found no match). */
  initialName?: string;
  /** Fired with the created record after a successful save. */
  onCreated?: (company: Company) => void;
  /** Fired when the user dismisses the form (Cancel). */
  onCancel: () => void;
}

export function QuickAddCompanyForm({ initialName, onCreated, onCancel }: Readonly<Props>) {
  const t = useTranslations();
  const { userId } = useAuth();
  const create = useCreateCompany();
  const picker = useTemplatePicker('company');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [registerFill, setRegisterFill] = useState<CompanyRegisterFill | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: initialName?.trim() ?? '',
      email: '',
      phone: '',
      website: '',
      industry: '',
      // What the API gives a new company when these are left out: its creator
      // as owner, and the workspace's first status (set below once the
      // statuses are in). Shown, so they can be changed.
      ownerId: userId ?? '',
      accountManagerId: '',
      status: '',
      lifecycleStage: '',
      vatNumber: '',
      registrationNumber: '',
      customFields: {},
    },
  });

  const firstStatus = useCustomerStatusOptions().options[0]?.value;
  useEffect(() => {
    if (firstStatus && !form.getFieldState('status').isDirty) form.setValue('status', firstStatus);
  }, [firstStatus, form]);

  /** Empties what the last pick filled in, except the name and what was changed since. */
  const undoRegisterFill = () => {
    if (!registerFill) return;
    for (const key of FILLABLE_FIELDS) {
      const value = registerFill[key];
      if (key !== 'name' && value !== undefined && form.getValues(key) === value) {
        form.setValue(key, '', { shouldDirty: true });
      }
    }
    setRegisterFill(null);
  };

  const onRegisterFill = (fill: CompanyRegisterFill) => {
    undoRegisterFill();
    // The field holds what was searched for. A VAT number without a name to it
    // is not the company's name.
    if (fill.name === undefined) form.setValue('name', '', { shouldDirty: true });
    for (const key of FILLABLE_FIELDS) {
      const value = fill[key];
      if (value !== undefined && picker.visibleSlugs.includes(key)) {
        form.setValue(key, value, { shouldDirty: true, shouldValidate: true });
      }
    }
    setRegisterFill(fill);
  };

  // Someone who empties the name they picked starts over with another company,
  // which must not get this one's address and numbers.
  const onNameTyped = (name: string) => {
    if (registerFill?.name && name.trim().length < 2) undoRegisterFill();
  };

  const filledAddress = registerFill?.primaryAddress;
  const filledSummary = registerFill
    ? [
        registerFill.source === 'vies' && registerFill.vatNumber,
        registerFill.legalForm,
        filledAddress && [filledAddress.line1, [filledAddress.postalCode, filledAddress.city].filter(Boolean).join(' ')]
          .filter(Boolean)
          .join(', '),
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const onSubmit = async (values: FormValues) => {
    setIsSubmitting(true);
    try {
      const payload = withRegisterFill(
        picker.buildPayload(values as Record<string, unknown>),
        registerFill,
        picker.visibleSlugs,
      );
      const res = await create.mutateAsync(payload as Parameters<typeof create.mutateAsync>[0]);
      toast.success(t('crm.quickAddCompany.createdSuccess'));
      onCreated?.(res.data);
    } catch {
      // useCreateCompany already toasts on error
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
      <TemplateFieldsRenderer
        entityType="company"
        visibleSlugs={picker.visibleSlugs}
        customFieldBySlug={picker.customFieldBySlug}
        form={form}
        templateId={picker.templateId}
        setTemplateId={picker.setTemplateId}
        templates={picker.templates}
        inputBySlug={{
          name: (input) => (
            <>
              <CompanyNameInput
                {...input}
                onFill={onRegisterFill}
                onChange={(event) => {
                  void input.onChange(event);
                  onNameTyped(event.target.value);
                }}
              />
              {registerFill && (
                <output className="block text-xs text-muted-foreground">
                  {t('crm.quickAddCompany.lookupFilled', {
                    source: registerFill.source === 'kvk' ? 'KvK' : 'VIES',
                  })}
                  {filledSummary ? ` · ${filledSummary}` : ''}
                </output>
              )}
            </>
          ),
        }}
      />

      {form.formState.errors.name && (
        <p className="text-xs text-destructive">
          {form.formState.errors.name.type === 'too_big'
            ? t('crm.quickAddCompany.nameTooLong', { max: 255 })
            : t('crm.quickAddCompany.nameRequired')}
        </p>
      )}
      {form.formState.errors.website && (
        <p className="text-xs text-destructive">{t('crm.quickAddCompany.websiteInvalid')}</p>
      )}
      {form.formState.errors.employeeCount && (
        <p className="text-xs text-destructive">{t('crm.quickAddCompany.employeeCountInvalid')}</p>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel} disabled={isSubmitting}>
          {t('crm.quickAddCompany.cancelButton')}
        </Button>
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? t('crm.quickAddCompany.savingLabel') : t('crm.quickAddCompany.saveButton')}
        </Button>
      </DialogFooter>
    </form>
  );
}
