import { useEffect, useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { Switch } from '@weldsuite/ui/components/switch';
import { useCreateTaxRate, useUpdateTaxRate } from '@/hooks/queries/use-accounting-queries';
import type { TaxRate } from '@/lib/api/domains/weldbooks';
import { useI18n } from '@/lib/i18n/provider';
import { hasBuiltInPercentage, parsePercentage, treatmentsOf } from './treatments';

const TYPES = ['sales', 'purchase', 'both'] as const;

function createSchema(
  messages: { nameRequired: string; rateInvalid: string; treatmentRequired: string },
  needsTreatment: boolean,
) {
  return z.object({
    name: z.string().trim().min(1, messages.nameRequired).max(100),
    rate: z.string().refine((value) => parsePercentage(value) !== null, messages.rateInvalid),
    treatmentId: needsTreatment ? z.string().min(1, messages.treatmentRequired) : z.string(),
    type: z.enum(TYPES),
    description: z.string(),
    isDefault: z.boolean(),
    isActive: z.boolean(),
  });
}

type FormValues = z.infer<ReturnType<typeof createSchema>>;

const EMPTY: FormValues = {
  name: '',
  rate: '',
  treatmentId: '',
  type: 'both',
  description: '',
  isDefault: false,
  isActive: true,
};

const typeOf = (rate: TaxRate): FormValues['type'] => TYPES.find((type) => type === rate.type) ?? 'both';

function valuesOf(taxRate: TaxRate | null): FormValues {
  if (!taxRate) return EMPTY;
  return {
    name: taxRate.name,
    rate: String(Number(taxRate.rate)),
    treatmentId: '',
    type: typeOf(taxRate),
    description: taxRate.description ?? '',
    isDefault: taxRate.isDefault === true,
    isActive: taxRate.isActive !== false,
  };
}

/** What a new rate takes over from the rate whose treatment it uses: its VAT return box and ledger account. */
function treatmentFields(treatment: TaxRate | undefined): Record<string, unknown> {
  if (!treatment) return {};
  const { taxCategoryCode, jurisdictionMetadata, ledgerAccountId } = treatment;
  return {
    ...(taxCategoryCode ? { taxCategoryCode } : {}),
    ...(jurisdictionMetadata ? { jurisdictionMetadata } : {}),
    ...(ledgerAccountId ? { ledgerAccountId } : {}),
  };
}

function FieldError({ id, message }: Readonly<{ id?: string; message: string | undefined }>) {
  return message ? <p id={id} className="text-sm text-destructive">{message}</p> : null;
}

interface TaxRateFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The rate being edited; null when adding one. */
  taxRate: TaxRate | null;
  /** Every rate of the entity: the treatments to choose from, and the current default. */
  rates: readonly TaxRate[];
  entityId: string;
  jurisdictionCode: string;
}

/**
 * Add or edit a tax rate of the entity. The percentage, the treatment and what the rate is used for are fixed once
 * it exists: reports and documents read them from the rate, so changing them would rewrite what was booked.
 */
export function TaxRateFormDialog({
  open,
  onOpenChange,
  taxRate,
  rates,
  entityId,
  jurisdictionCode,
}: Readonly<TaxRateFormDialogProps>) {
  const { t } = useI18n();
  const tr = t.weldbooksUs.setup.taxRates;
  const createRate = useCreateTaxRate();
  const updateRate = useUpdateTaxRate();

  const treatments = useMemo(() => treatmentsOf(rates), [rates]);
  const needsTreatment = !taxRate && treatments.length > 0;
  const schema = useMemo(
    () =>
      createSchema(
        { nameRequired: tr.nameRequired, rateInvalid: tr.rateInvalid, treatmentRequired: tr.treatmentRequired },
        needsTreatment,
      ),
    [tr.nameRequired, tr.rateInvalid, tr.treatmentRequired, needsTreatment],
  );

  const form = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: EMPTY });

  useEffect(() => {
    if (!open) return;
    form.reset(valuesOf(taxRate));
    // Reset only when the dialog opens for another rate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, taxRate?.id]);

  const treatmentId = form.watch('treatmentId');
  const treatment = treatments.find((rate) => rate.id === treatmentId);
  const rateLocked = Boolean(taxRate) || hasBuiltInPercentage(treatment);
  const typeLocked = Boolean(taxRate) || Boolean(treatment);
  const pending = createRate.isPending || updateRate.isPending;
  const errors = form.formState.errors;
  const typeLabels = { sales: tr.typeSales, purchase: tr.typePurchase, both: tr.typeBoth };

  const chooseTreatment = (id: string) => {
    const next = treatments.find((rate) => rate.id === id);
    if (!next) return;
    form.setValue('treatmentId', id, { shouldValidate: form.formState.isSubmitted });
    form.setValue('type', typeOf(next));
    form.setValue('rate', String(Number(next.rate)), { shouldValidate: form.formState.isSubmitted });
  };

  /** One default per entity: a new default takes the mark from the others. */
  const unsetOtherDefaults = async (savedId: string | undefined) => {
    try {
      await Promise.all(
        rates
          .filter((rate) => rate.isDefault && rate.id !== savedId)
          .map((rate) => updateRate.mutateAsync({ id: rate.id, data: { isDefault: false } })),
      );
    } catch {
      toast.error(tr.defaultFailed);
    }
  };

  const submit = async (values: FormValues) => {
    const shared = {
      name: values.name.trim(),
      description: values.description.trim(),
      isDefault: values.isDefault,
      isActive: values.isActive,
    };
    try {
      let savedId = taxRate?.id;
      if (taxRate) {
        await updateRate.mutateAsync({ id: taxRate.id, data: shared });
      } else {
        const created = await createRate.mutateAsync({
          ...shared,
          entityId,
          jurisdictionCode,
          rate: String(parsePercentage(values.rate)),
          type: values.type,
          ...treatmentFields(treatment),
        });
        savedId = created.data?.id;
      }
      toast.success(taxRate ? tr.updated : tr.created);
      if (values.isDefault) await unsetOtherDefaults(savedId);
      onOpenChange(false);
    } catch (err) {
      toast.error(tr.saveFailed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  return (
    <Dialog open={open} onOpenChange={pending ? undefined : onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={form.handleSubmit(submit)} className="space-y-4" noValidate>
          <DialogHeader>
            <DialogTitle>{taxRate ? tr.editTitle : tr.addTitle}</DialogTitle>
            <DialogDescription>{tr.intro}</DialogDescription>
          </DialogHeader>

          {needsTreatment ? (
            <div className="space-y-2">
              <Label htmlFor="tax-rate-treatment">{tr.treatment} *</Label>
              <Select value={treatmentId} onValueChange={chooseTreatment}>
                <SelectTrigger
                  id="tax-rate-treatment"
                  aria-invalid={errors.treatmentId ? true : undefined}
                  aria-describedby="tax-rate-treatment-help"
                >
                  <SelectValue placeholder={tr.treatmentPlaceholder} />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {treatments.map((rate) => (
                    <SelectItem key={rate.id} value={rate.id}>
                      {rate.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p id="tax-rate-treatment-help" className="text-xs text-muted-foreground">{tr.treatmentHelp}</p>
              <FieldError message={errors.treatmentId?.message} />
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="tax-rate-name">{tr.name} *</Label>
            <Input
              id="tax-rate-name"
              maxLength={100}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? 'tax-rate-name-error' : undefined}
              {...form.register('name')}
            />
            <FieldError id="tax-rate-name-error" message={errors.name?.message} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="tax-rate-rate">{tr.rate} *</Label>
            <Input
              id="tax-rate-rate"
              inputMode="decimal"
              autoComplete="off"
              readOnly={rateLocked}
              className={rateLocked ? 'bg-muted' : undefined}
              aria-invalid={errors.rate ? true : undefined}
              aria-describedby={[taxRate ? 'tax-rate-rate-help' : '', errors.rate ? 'tax-rate-rate-error' : '']
                .filter(Boolean)
                .join(' ') || undefined}
              {...form.register('rate')}
            />
            {taxRate ? <p id="tax-rate-rate-help" className="text-xs text-muted-foreground">{tr.rateLocked}</p> : null}
            <FieldError id="tax-rate-rate-error" message={errors.rate?.message} />
          </div>

          <div className="space-y-2">
            <Label htmlFor="tax-rate-type">{tr.type}</Label>
            <Controller
              control={form.control}
              name="type"
              render={({ field }) => (
                <Select
                  value={field.value}
                  disabled={typeLocked}
                  // The select reports "" while its options load; nobody can choose it.
                  onValueChange={(next) => {
                    if (next) field.onChange(next);
                  }}
                >
                  <SelectTrigger id="tax-rate-type">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {typeLabels[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
            {treatment ? <p className="text-xs text-muted-foreground">{tr.typeLocked}</p> : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="tax-rate-description">{tr.description}</Label>
            <Input id="tax-rate-description" {...form.register('description')} />
          </div>

          {(['isDefault', 'isActive'] as const).map((name) => (
            <div key={name} className="flex items-start justify-between gap-4">
              <div>
                <Label htmlFor={`tax-rate-${name}`}>{name === 'isDefault' ? tr.isDefault : tr.active}</Label>
                <p id={`tax-rate-${name}-help`} className="text-xs text-muted-foreground">
                  {name === 'isDefault' ? tr.isDefaultHelp : tr.activeHelp}
                </p>
              </div>
              <Controller
                control={form.control}
                name={name}
                render={({ field }) => (
                  <Switch
                    id={`tax-rate-${name}`}
                    aria-describedby={`tax-rate-${name}-help`}
                    checked={field.value}
                    onCheckedChange={field.onChange}
                  />
                )}
              />
            </div>
          ))}

          <DialogFooter className="gap-2 sm:gap-0">
            <Button type="button" variant="outline" disabled={pending} onClick={() => onOpenChange(false)}>
              {tr.cancel}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? tr.saving : tr.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
