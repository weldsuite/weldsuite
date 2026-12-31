import type { InsightReport } from '@weldsuite/app-api-client/schemas/insights';
import { useCan } from '@weldsuite/permissions/react';
import { AnalyticsReportsList } from '@/components/analytics/analytics-reports-list';
import {
  useCreateInsightReport,
  useDeleteInsightReport,
  useDuplicateInsightReport,
  useUpdateInsightReport,
} from '@/hooks/queries/use-insights-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useInsightErrorMessage } from '../hooks/use-insight-error-message';
import { REPORTS_PATH } from '../lib/paths';

/** WeldInsights' saved reports, in the list WeldFlow's analytics uses too. */
export function ReportsList({ reports }: Readonly<{ reports: InsightReport[] }>) {
  const { t } = useI18n();
  const errorMessage = useInsightErrorMessage();
  const canCreate = useCan('weldinsights:dashboards:create');
  const mayUpdate = useCan('weldinsights:dashboards:update');
  const mayDelete = useCan('weldinsights:dashboards:delete');
  const createReport = useCreateInsightReport();
  const updateReport = useUpdateInsightReport();
  const duplicateReport = useDuplicateInsightReport();
  const deleteReport = useDeleteInsightReport();

  return (
    <AnalyticsReportsList
      reports={reports}
      basePath={REPORTS_PATH}
      isSaving={createReport.isPending || updateReport.isPending || deleteReport.isPending}
      onCreate={canCreate ? async (fields) => (await createReport.mutateAsync(fields)).data.id : undefined}
      onUpdate={(id, input) => updateReport.mutateAsync({ id, input })}
      onDelete={(id) => deleteReport.mutateAsync(id)}
      onDuplicate={canCreate ? (id) => duplicateReport.mutateAsync(id) : undefined}
      canUpdate={(report) => mayUpdate && report.canEdit}
      canDelete={(report) => mayDelete && report.canEdit}
      errorMessage={errorMessage}
      titlePlaceholder={t.weldinsights.reports.titlePlaceholder}
      emptyDescription={t.weldinsights.reports.emptyDescription}
      emptyStateClassName="min-h-[calc(100dvh-200px)]"
    />
  );
}
