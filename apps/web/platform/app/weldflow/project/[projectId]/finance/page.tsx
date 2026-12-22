import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Link } from '@/lib/router';
import { useProjectPermissions } from '@/app/weldflow/contexts/project-permission-context';
import { useProject } from '@/hooks/queries/use-projects-queries';
import { useFinanceSnapshots, useProjectFinance } from '@/hooks/queries/use-project-finance-queries';
import { BreakdownTable } from './_components/breakdown-table';
import { CurveChart } from './_components/curve-chart';
import { FinanceErrorState, PercentOnlyNotice, useFinanceEnv } from './_components/finance-parts';
import { FlowFinanceOverviewSkeleton } from '@/app/weldflow/project/[projectId]/sections-skeletons';

/** Finance › Overview: the S-curve and the cost by deliverable. */
export default function FinanceOverviewPage() {
  const { projectId, copy, format } = useFinanceEnv();
  const finance = useProjectFinance(projectId);
  const snapshots = useFinanceSnapshots(projectId);
  const project = useProject(projectId);
  const { isAdmin } = useProjectPermissions();

  if (finance.isLoading) return <FlowFinanceOverviewSkeleton />;
  if (finance.isError || !finance.data) return <FinanceErrorState onRetry={() => void finance.refetch()} />;

  const data = finance.data;
  const startDate = project.data?.data?.startDate ?? null;
  const endDate = project.data?.data?.endDate ?? null;

  return (
    <div className="flex flex-col gap-4">
      {data.canSeeAmounts ? null : <PercentOnlyNotice />}
      {data.canSeeAmounts && data.figures.budget === null ? (
        <InfoBanner
          variant="neutral"
          title={copy.states.noBudgetTitle}
          action={
            isAdmin ? (
              <Link href={`/weldflow/project/${projectId}/settings#general`} className="text-sm font-medium underline">
                {copy.budget.set}
              </Link>
            ) : undefined
          }
        >
          {copy.states.noBudgetDescription}
        </InfoBanner>
      ) : null}
      {data.excludedLines > 0 ? <PercentOnlyNotice message={format(copy.states.excluded, { count: data.excludedLines })} /> : null}

      <CurveChart finance={data} snapshots={snapshots.data ?? []} startDate={startDate} endDate={endDate} />

      <BreakdownTable finance={data} />
    </div>
  );
}
