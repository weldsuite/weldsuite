import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import {
  useFinanceSettings,
  useProjectFinance,
  useSaveForecast,
} from '@/hooks/queries/use-project-finance-queries';
import { numberFieldText, parseLocaleNumber } from '@/lib/i18n/parse-number';
import { useProjectPermissions } from '@/app/weldflow/contexts/project-permission-context';
import { formatMoney, formatSigned } from '../_lib/finance';
import { FinanceErrorState, PercentOnlyNotice, Tile, useFinanceEnv } from '../_components/finance-parts';
import { FlowFinanceForecastSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

interface ForecastFormValues {
  amount: string;
  reason: string;
}

type ForecastCopy = ReturnType<typeof useFinanceEnv>['copy']['forecast'];

function forecastSourceNote(source: string | null | undefined, c: ForecastCopy): string | undefined {
  const notes: Record<string, string> = { manual: c.manual, cpi: c.calculated, budget: c.calculatedBudget };
  return source ? notes[source] : undefined;
}

type ManualForecast = NonNullable<NonNullable<ReturnType<typeof useFinanceSettings>['data']>['manualForecast']>;

function ForecastFormSection({
  projectId,
  mayEdit,
  manual,
  currency,
}: Readonly<{ projectId: string; mayEdit: boolean; manual: ManualForecast | null; currency: string | null }>) {
  const { copy, format, intlLocale } = useFinanceEnv();
  const c = copy.forecast;
  const save = useSaveForecast(projectId);
  const schema = z.object({
    amount: z
      .string()
      .trim()
      .min(1, c.form.amountRequired)
      .refine((value) => (parseLocaleNumber(value, intlLocale) ?? -1) >= 0, c.form.amountInvalid),
    reason: z.string().trim().min(1, c.form.reasonRequired).max(1000, c.form.reasonTooLong),
  });
  const form = useForm<ForecastFormValues>({ resolver: zodResolver(schema), defaultValues: { amount: '', reason: '' } });
  const { reset } = form;
  useEffect(() => {
    reset({ amount: numberFieldText(manual?.amount, intlLocale), reason: manual?.reason ?? '' });
  }, [manual?.amount, manual?.reason, reset, intlLocale]);

  const submit = (values: ForecastFormValues) =>
    save.mutate(
      { forecast: parseLocaleNumber(values.amount, intlLocale), reason: values.reason.trim() },
      { onSuccess: () => toast.success(c.form.saved), onError: () => toast.error(c.form.saveFailed) },
    );
  const clear = () =>
    save.mutate({ forecast: null }, { onSuccess: () => toast.success(c.form.cleared), onError: () => toast.error(c.form.saveFailed) });

  return (
    <section aria-labelledby="forecast-form-title" className="rounded-lg border bg-card p-4">
      <h3 id="forecast-form-title" className="text-sm font-semibold">
        {c.form.title}
      </h3>
      {mayEdit ? (
        <form onSubmit={form.handleSubmit(submit)} noValidate className="mt-3 flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="forecast-amount">{c.form.amount}</Label>
            <Input id="forecast-amount" inputMode="decimal" aria-describedby="forecast-amount-hint" aria-invalid={!!form.formState.errors.amount} {...form.register('amount')} />
            <p id="forecast-amount-hint" className="text-xs text-muted-foreground">
              {format(c.form.amountHint, { currency: currency ?? 'EUR' })}
            </p>
            {form.formState.errors.amount ? <p role="alert" className="text-xs text-destructive">{form.formState.errors.amount.message}</p> : null}
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="forecast-reason">{c.form.reason}</Label>
            <Textarea id="forecast-reason" rows={3} aria-describedby="forecast-reason-hint" aria-invalid={!!form.formState.errors.reason} {...form.register('reason')} />
            <p id="forecast-reason-hint" className="text-xs text-muted-foreground">
              {c.form.reasonHint}
            </p>
            {form.formState.errors.reason ? <p role="alert" className="text-xs text-destructive">{form.formState.errors.reason.message}</p> : null}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? c.form.saving : c.form.save}
            </Button>
            {manual ? (
              <Button type="button" variant="outline" disabled={save.isPending} onClick={clear}>
                {c.form.clear}
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">{c.form.readOnly}</p>
      )}
    </section>
  );
}

type ForecastHistoryEntries = NonNullable<ReturnType<typeof useFinanceSettings>['data']>['history'];

function ForecastHistory({ history, currency }: Readonly<{ history: ForecastHistoryEntries; currency: string | null }>) {
  const { copy, intlLocale } = useFinanceEnv();
  const c = copy.forecast;
  const date = (iso: string) => new Intl.DateTimeFormat(intlLocale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
  return (
    <section aria-labelledby="forecast-history-title" className="rounded-lg border bg-card p-4">
      <h3 id="forecast-history-title" className="text-sm font-semibold">
        {c.history.title}
      </h3>
      {history.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{c.history.empty}</p>
      ) : (
        <ol className="mt-2">
          {history.map((entry) => (
            <li key={entry.setAt} className="border-t py-2.5 first:border-t-0">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold tabular-nums">{entry.amount === null ? c.history.cleared : formatMoney(entry.amount, currency, intlLocale)}</span>
                <span className="text-xs text-muted-foreground">{date(entry.setAt)}</span>
              </div>
              {entry.reason ? <p className="mt-0.5 text-sm text-muted-foreground">{entry.reason}</p> : null}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Finance › Forecast: the forecast at completion, a manual one with its reason, and the history. */
export default function FinanceForecastPage() {
  const { projectId, copy, intlLocale } = useFinanceEnv();
  const c = copy.forecast;
  const finance = useProjectFinance(projectId);
  const settings = useFinanceSettings(projectId);
  const { isAdmin } = useProjectPermissions();
  const { can } = usePermissions();
  const mayEdit = isAdmin && can('projects:update');

  if (finance.isLoading || settings.isLoading) return <FlowFinanceForecastSkeleton />;
  if (finance.isError || !finance.data || settings.isError || !settings.data) {
    return <FinanceErrorState onRetry={() => { void finance.refetch(); void settings.refetch(); }} />;
  }

  const data = finance.data;
  const { figures } = data;
  const money = (value: string | null) => formatMoney(value, data.currency, intlLocale);
  const overBudget = Number(figures.variance ?? 0) > 0;
  const sourceNote = forecastSourceNote(figures.forecastSource, c);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-base font-semibold">{c.title}</h2>
        <p className="text-sm text-muted-foreground">{c.description}</p>
      </div>
      {data.canSeeAmounts ? null : <PercentOnlyNotice />}

      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(12rem,1fr))]">
        <Tile label={c.current} value={money(figures.forecast)} note={sourceNote} tone={overBudget ? 'warning' : 'default'} />
        <Tile label={c.budget} value={money(figures.budget)} />
        <Tile label={c.variance} value={formatSigned(figures.variance, data.currency, intlLocale)} />
      </div>

      {data.canSeeAmounts ? (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <ForecastFormSection projectId={projectId} mayEdit={mayEdit} manual={settings.data.manualForecast ?? null} currency={data.currency} />

          <ForecastHistory history={settings.data.history} currency={data.currency} />
        </div>
      ) : null}
    </div>
  );
}
