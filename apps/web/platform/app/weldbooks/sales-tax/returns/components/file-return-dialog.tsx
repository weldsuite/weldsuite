import { useEffect, useMemo, useState } from 'react';
import { useForm, type FieldError, type UseFormRegisterReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { useI18n } from '@/lib/i18n/provider';
import { useFileTaxReturn } from '@/hooks/queries/use-weldbooks-sales-tax-center-queries';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import type { FileReturnResult, TaxReturnDetail } from '@/lib/api/domains/weldbooks-sales-tax-center';
import { fill } from '../../shared/text';
import { isRecalculateConflict } from '../return-model';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

interface FileResultViewProps {
  result: FileReturnResult;
  onOpenChange: (open: boolean) => void;
  onRecordPayment: () => void;
}

/** What the server said about the filing, and the way on to the payment. */
function FileResultView({ result, onOpenChange, onRecordPayment }: Readonly<FileResultViewProps>) {
  const { t } = useI18n();
  const tf = t.weldbooksUs.salesTax.center.returnPage.fileDialog;
  const warningTitles = tf.warningTitles as Record<string, string>;
  const warningDescriptions = tf.warningDescriptions as Record<string, string>;

  return (
    <div className="space-y-3" data-testid="file-result">
      {result.warnings.length === 0 ? (
        <InfoBanner variant="success">
          <p>{tf.noWarnings}</p>
        </InfoBanner>
      ) : (
        result.warnings.map((warning) => (
          <InfoBanner key={warning.code} variant="warning" title={warningTitles[warning.code] ?? warning.code}>
            <p>{warningDescriptions[warning.code] ?? warning.message}</p>
          </InfoBanner>
        ))
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
          {tf.later}
        </Button>
        <Button
          type="button"
          onClick={() => {
            onOpenChange(false);
            onRecordPayment();
          }}
        >
          {tf.recordPayment}
        </Button>
      </DialogFooter>
    </div>
  );
}

interface FileNoticesProps {
  recalcNeeded: boolean;
  recalculating: boolean;
  onRecalculate: () => void;
  findingsCount: number;
}

/** Above the fields: the ledger moved since the calculation, and what the pre-file check found. */
function FileNotices({ recalcNeeded, recalculating, onRecalculate, findingsCount }: Readonly<FileNoticesProps>) {
  const { t, plural } = useI18n();
  const tf = t.weldbooksUs.salesTax.center.returnPage.fileDialog;

  return (
    <>
      {recalcNeeded ? (
        <InfoBanner variant="danger"
          title={tf.recalcTitle}
          data-testid="recalculate-notice"
          action={
            <Button type="button" size="sm" onClick={onRecalculate} disabled={recalculating}>
              {recalculating ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
              {tf.recalcAction}
            </Button>
          }
        >
          <p>{tf.recalcDescription}</p>
        </InfoBanner>
      ) : null}
      {findingsCount > 0 ? (
        <InfoBanner variant="warning">
          <p>{plural(findingsCount, tf.findingsNote)}</p>
        </InfoBanner>
      ) : null}
    </>
  );
}

interface FieldProps<Name extends string> {
  registration: UseFormRegisterReturn<Name>;
  error: FieldError | undefined;
}

/** The agency's confirmation number, with its error or a hint. */
function ConfirmationField({ registration, error }: Readonly<FieldProps<'confirmationNumber'>>) {
  const { t } = useI18n();
  const tf = t.weldbooksUs.salesTax.center.returnPage.fileDialog;

  return (
    <div className="space-y-2">
      <Label htmlFor="file-confirmation">{tf.confirmation}</Label>
      <Input
        id="file-confirmation"
        autoComplete="off"
        maxLength={255}
        aria-invalid={Boolean(error)}
        {...registration}
      />
      {error ? (
        <p className="text-sm text-destructive">{error.message}</p>
      ) : (
        <p className="text-xs text-muted-foreground">{tf.confirmationHint}</p>
      )}
    </div>
  );
}

/** The day the return was filed with the agency. */
function FiledDateField({ registration, error }: Readonly<FieldProps<'filedAt'>>) {
  const { t } = useI18n();
  const tf = t.weldbooksUs.salesTax.center.returnPage.fileDialog;

  return (
    <div className="space-y-2">
      <Label htmlFor="file-date">{tf.filedDate}</Label>
      <Input id="file-date" type="date" aria-invalid={Boolean(error)} {...registration} />
      {error ? <p className="text-sm text-destructive">{error.message}</p> : null}
    </div>
  );
}

/** Cancel, and the submit button while the filing is sent. */
function FileFormFooter({ pending, onCancel }: Readonly<{ pending: boolean; onCancel: () => void }>) {
  const { t } = useI18n();
  const tc = t.weldbooksUs.salesTax.center;
  const tf = tc.returnPage.fileDialog;

  return (
    <DialogFooter>
      <Button type="button" variant="outline" onClick={onCancel}>
        {tc.common.cancel}
      </Button>
      <Button type="submit" disabled={pending}>
        {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" aria-hidden="true" /> : null}
        {pending ? tf.submitting : tf.submit}
      </Button>
    </DialogFooter>
  );
}

interface FileReturnDialogProps {
  ret: TaxReturnDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Issues the pre-file check found, when it ran. */
  findingsCount?: number;
  /** The ledger moved since the calculation: calculate the return again. False when it did not work. */
  onRecalculate: () => Promise<boolean>;
  /** Go on to the payment after filing. */
  onRecordPayment: () => void;
}

/** Marks a return filed with the agency's confirmation number, and shows what the server says about it. */
export function FileReturnDialog({
  ret,
  open,
  onOpenChange,
  findingsCount = 0,
  onRecalculate,
  onRecordPayment,
}: Readonly<FileReturnDialogProps>) {
  const { t } = useI18n();
  const tf = t.weldbooksUs.salesTax.center.returnPage.fileDialog;
  const { today, formatDate } = useWeldbooksFormat();
  const fileReturn = useFileTaxReturn(ret.id);
  const [result, setResult] = useState<FileReturnResult | null>(null);
  const [recalcNeeded, setRecalcNeeded] = useState(false);
  const [recalculating, setRecalculating] = useState(false);

  const schema = useMemo(
    () =>
      z
        .object({
          confirmationNumber: z.string().trim().min(1, tf.confirmationRequired).max(255),
          filedAt: z.string().regex(DAY, tf.dateRequired),
        })
        .refine((values) => values.filedAt >= ret.periodEnd, {
          path: ['filedAt'],
          message: fill(tf.dateBeforePeriod, { date: formatDate(ret.periodEnd) }),
        }),
    [tf, ret.periodEnd, formatDate],
  );
  type Values = z.infer<typeof schema>;

  const defaults = useMemo<Values>(() => {
    const now = today();
    return { confirmationNumber: '', filedAt: now >= ret.periodEnd ? now : ret.periodEnd };
  }, [today, ret.periodEnd]);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: defaults });

  // Every opening starts from a clean form.
  useEffect(() => {
    if (open) {
      reset(defaults);
      setResult(null);
      setRecalcNeeded(false);
    }
  }, [open, defaults, reset]);

  const filedAt = watch('filedAt');
  const late = Boolean(ret.dueDate && DAY.test(filedAt) && filedAt > ret.dueDate);
  const resultSummary = result?.warnings.length === 0 ? tf.noWarnings : tf.warningsTitle;

  const onSubmit = async (values: Values) => {
    setRecalcNeeded(false);
    try {
      setResult(await fileReturn.mutateAsync({ confirmationNumber: values.confirmationNumber.trim(), filedAt: values.filedAt }));
    } catch (err) {
      if (isRecalculateConflict(err)) {
        setRecalcNeeded(true);
        return;
      }
      toast.error(tf.failed, { description: err instanceof Error ? err.message : undefined });
    }
  };

  const recalculate = async () => {
    setRecalculating(true);
    try {
      if (await onRecalculate()) onOpenChange(false);
    } finally {
      setRecalculating(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{result ? tf.filedTitle : tf.title}</DialogTitle>
          <DialogDescription>{result ? resultSummary : fill(tf.description, { agency: ret.agency.name })}</DialogDescription>
        </DialogHeader>

        {result ? (
          <FileResultView result={result} onOpenChange={onOpenChange} onRecordPayment={onRecordPayment} />
        ) : (
          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <FileNotices
              recalcNeeded={recalcNeeded}
              recalculating={recalculating}
              onRecalculate={() => void recalculate()}
              findingsCount={findingsCount}
            />

            <ConfirmationField registration={register('confirmationNumber')} error={errors.confirmationNumber} />
            <FiledDateField registration={register('filedAt')} error={errors.filedAt} />

            {late && ret.dueDate ? (
              <InfoBanner variant="warning" data-testid="late-notice">
                <p>{fill(tf.late, { date: formatDate(ret.dueDate) })}</p>
              </InfoBanner>
            ) : null}

            <FileFormFooter pending={fileReturn.isPending} onCancel={() => onOpenChange(false)} />
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
