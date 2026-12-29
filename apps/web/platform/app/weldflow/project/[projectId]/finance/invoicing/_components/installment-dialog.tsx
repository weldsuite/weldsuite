import { useEffect, useMemo } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm, type Control } from 'react-hook-form';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Input } from '@weldsuite/ui/components/input';
import { SegmentedControl } from '@weldsuite/ui/components/segmented-control';
import { DateField, FieldFrame, SelectField, TextField, useFieldIds } from '@/app/weldflow/project/[projectId]/raid/_components/form-fields';
import { useProjectMilestones } from '@/hooks/queries/use-project-control-queries';
import { useSaveInstallment } from '@/hooks/queries/use-weldbooks-time-billing-queries';
import type { Installment } from '@/lib/api/domains/weldbooks-time-billing';
import { useI18n } from '@/lib/i18n/provider';
import { formOf, inputOf, installmentSchema, type InstallmentForm } from '../_lib/installments';

/** A percentage or an amount, typed with a point or a comma. */
function DecimalField({ control, name, label }: Readonly<{ control: Control<InstallmentForm>; name: 'percentage' | 'amount'; label: string }>) {
  const { id } = useFieldIds(undefined);
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <FieldFrame id={id} label={label} error={fieldState.error}>
          <Input {...field} id={id} inputMode="decimal" autoComplete="off" aria-invalid={fieldState.invalid} />
        </FieldFrame>
      )}
    />
  );
}

interface InstallmentDialogProps {
  projectId: string;
  currency: string;
  /** Percentages need a price; without one a new installment starts as an amount. */
  hasPrice: boolean;
  open: boolean;
  /** Null adds a new one. */
  installment: Installment | null;
  onClose: () => void;
}

/** Add or change one installment: a percentage or an amount, due on a date or at a milestone. */
export function InstallmentDialog({ projectId, currency, hasPrice, open, installment, onClose }: Readonly<InstallmentDialogProps>) {
  const { t } = useI18n();
  const copy = t.flowFinance.installments.form;
  const save = useSaveInstallment(projectId);
  const milestones = useProjectMilestones(projectId, open);
  const schema = useMemo(() => installmentSchema(copy), [copy]);
  const form = useForm<InstallmentForm>({ resolver: zodResolver(schema), mode: 'onTouched', defaultValues: formOf(installment, hasPrice) });
  const { reset, control, watch, setValue } = form;
  useEffect(() => {
    if (open) reset(formOf(installment, hasPrice));
    // A refetch while the dialog is open must not throw away what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, installment?.id, reset]);

  const kind = watch('kind');
  const due = watch('due');
  const options = (milestones.data ?? []).map(({ id, name }) => ({ value: id, label: name }));
  // The list needs its own permission; the installment's own milestone is always there to keep.
  const own = installment?.milestone;
  if (own && !options.some((option) => option.value === own.id)) options.push({ value: own.id, label: own.name });

  const submit = form.handleSubmit((values) => {
    save.mutate(
      { id: installment?.id ?? null, input: inputOf(values) },
      {
        onSuccess: () => {
          toast.success(installment ? copy.saved : copy.added);
          onClose();
        },
        onError: () => toast.error(copy.saveFailed),
      },
    );
  });

  return (
    <Dialog open={open} onOpenChange={(next) => (next || save.isPending ? undefined : onClose())}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{installment ? copy.editTitle : copy.addTitle}</DialogTitle>
          <DialogDescription>{copy.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <TextField control={control} name="name" label={copy.name} placeholder={copy.namePlaceholder} autoFocus />
          <div className="flex flex-col gap-3">
            <SegmentedControl
              ariaLabel={copy.valueKind}
              value={kind}
              onChange={(next) => setValue('kind', next)}
              options={[
                { value: 'percentage', label: copy.percentage },
                { value: 'amount', label: copy.amount },
              ]}
            />
            {kind === 'percentage' ? (
              <DecimalField key="percentage" control={control} name="percentage" label={copy.percentageLabel} />
            ) : (
              <DecimalField key="amount" control={control} name="amount" label={copy.amountLabel.replace('{currency}', currency)} />
            )}
          </div>
          <div className="flex flex-col gap-3">
            <SegmentedControl
              ariaLabel={copy.dueKind}
              value={due}
              onChange={(next) => setValue('due', next)}
              options={[
                { value: 'date', label: copy.date },
                { value: 'milestone', label: copy.milestone },
              ]}
            />
            {due === 'date' ? (
              <DateField control={control} name="dueOn" label={copy.dateLabel} />
            ) : (
              <SelectField
                control={control}
                name="milestoneId"
                label={copy.milestoneLabel}
                description={milestones.isSuccess && options.length === 0 ? copy.noMilestones : copy.milestoneHint}
                placeholder={copy.milestonePlaceholder}
                options={options}
              />
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={save.isPending} onClick={onClose}>
              {copy.cancel}
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? copy.saving : copy.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
