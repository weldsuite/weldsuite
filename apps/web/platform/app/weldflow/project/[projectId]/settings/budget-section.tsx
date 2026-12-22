import { useEffect, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { Link } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { useProject, projectKeys } from '@/hooks/queries/use-projects-queries';
import { useBaselines } from '@/hooks/queries/use-flow-approvals-queries';
import { financeKeys } from '@/hooks/queries/use-project-finance-queries';
import { projectsApi } from '@/app/weldflow/lib/api-client';
import { BudgetFields } from '@/app/weldflow/components/budget-fields';
import { budgetErrors, budgetFieldValue, budgetLocks, budgetUpdate, EMPTY_BUDGET, type BudgetForm } from '@/app/weldflow/lib/budget';

/**
 * The project's budget. Saved with its own button, not as you type: the Finance
 * tab is computed from it. What a baseline has agreed is read-only here; a
 * change request moves it (FLOW-012).
 */
export function BudgetSection({ projectId }: Readonly<{ projectId: string }>) {
  const { t } = useI18n();
  const copy = t.flowFinance.budget;
  const queryClient = useQueryClient();
  const project = useProject(projectId);
  const baselines = useBaselines(projectId);
  const [form, setForm] = useState<BudgetForm>(EMPTY_BUDGET);
  const [saving, setSaving] = useState(false);

  const stored = project.data?.data;
  const amount = stored?.budgetedAmount;
  const hours = stored?.budgetedHours;
  const currency = stored?.budgetCurrency;
  useEffect(() => {
    setForm({ amount: budgetFieldValue(amount), hours: budgetFieldValue(hours), currency: currency || EMPTY_BUDGET.currency });
  }, [amount, hours, currency]);

  if (project.isError || baselines.isError) return <InlineError>{copy.loadFailed}</InlineError>;
  // Not shown until the baselines are known: a field must not be editable first and locked a moment later.
  if (!stored || !baselines.data) return null;

  const locks = budgetLocks(baselines.data);
  const locked = locks.amount || locks.hours || locks.currency;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    const errors = budgetErrors(form);
    if (errors.amount || errors.hours) return;
    setSaving(true);
    const result = await projectsApi.update(projectId, budgetUpdate(form, locks));
    setSaving(false);
    if (!result.success) {
      toast.error(result.error || copy.saveFailed);
      return;
    }
    toast.success(copy.saved);
    void queryClient.invalidateQueries({ queryKey: projectKeys.all });
    void queryClient.invalidateQueries({ queryKey: financeKeys.all });
  };

  return (
    <form noValidate onSubmit={save} aria-labelledby="project-budget-heading" className="space-y-3">
      <div>
        <h3 id="project-budget-heading" className="text-sm font-medium">{copy.title}</h3>
        <p className="text-xs text-muted-foreground">{copy.description}</p>
      </div>
      <BudgetFields value={form} onChange={setForm} locks={locks} />
      {locked ? (
        <p className="text-xs text-muted-foreground">
          {copy.locked}{' '}
          <Link href={`/weldflow/project/${projectId}/governance/changes`} className="underline">
            {copy.changeRequests}
          </Link>
        </p>
      ) : null}
      {locks.amount && locks.hours && locks.currency ? null : (
        <Button type="submit" variant="outline" disabled={saving}>
          {saving ? copy.saving : copy.save}
        </Button>
      )}
    </form>
  );
}
