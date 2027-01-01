import type { ReactNode } from 'react';
import { AnalyticsReportsList } from '@/components/analytics/analytics-reports-list';
import {
  useCreateProjectAnalyticsReport,
  useDeleteProjectAnalyticsReport,
  useUpdateProjectAnalyticsReport,
} from '@/hooks/queries/use-projects-queries';

// Type definition for analytics report (previously imported from actions)
export interface AnalyticsReport {
  id: string;
  title: string;
  description?: string;
  chartCount: number;
  createdAt: string;
  updatedAt: string;
}

interface AnalyticsListClientProps {
  reports: AnalyticsReport[];
  /** Base path for report links (default `/weldflow/analytics`). */
  basePath?: string;
  /** Set on a project's analytics page so new reports are created for that project. */
  projectId?: string;
  /** Passed to EntityList; the page's frame decides it (`-16` under the dashboard's padded main). */
  stickyOffset?: number;
  /** Passed to EntityList, e.g. to centre the empty state in a project tab. */
  emptyStateClassName?: string;
  /** Shown on the left of the list's top bar, e.g. a view switch (a project's Sprints and Custom reports). */
  leftActionButtons?: ReactNode;
}

/**
 * The WeldFlow analytics reports list. The workspace Analytics page and every
 * project's Analytics tab render this same component, so they stay one design;
 * the page around it owns the breadcrumbs and the frame.
 */
export function AnalyticsListClient({ projectId, basePath = '/weldflow/analytics', ...list }: Readonly<AnalyticsListClientProps>) {
  const createReport = useCreateProjectAnalyticsReport();
  const updateReport = useUpdateProjectAnalyticsReport();
  const deleteReport = useDeleteProjectAnalyticsReport();

  return (
    <AnalyticsReportsList
      {...list}
      basePath={basePath}
      isSaving={createReport.isPending || updateReport.isPending || deleteReport.isPending}
      onCreate={async (fields) => (await createReport.mutateAsync({ ...fields, projectId })).data?.id}
      onUpdate={(reportId, data) => updateReport.mutateAsync({ reportId, data })}
      onDelete={(id) => deleteReport.mutateAsync(id)}
    />
  );
}
