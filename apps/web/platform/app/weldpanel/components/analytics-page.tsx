/**
 * Shell of an analytics page: waits for the current project, handles "no
 * project" and "projects failed to load", then renders the page title row and
 * `children(project)` in the library's `DashboardPage`.
 *
 * `AnalyticsListPage` is the shell of a record list (users, reports, cohorts,
 * …): no title block, the page name in the breadcrumb, and the standard
 * `PanelEntityList` filling the page, like every list in the platform.
 */

import type { ReactNode } from 'react';
import { ChartSpline } from 'lucide-react';
import type { PanelProjectDto } from '@weldsuite/app-api-client/schemas/weldpanel';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { useCurrentProject } from '../lib/use-current-project';

interface AnalyticsPageProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  children: (project: PanelProjectDto) => ReactNode;
  className?: string;
  /** Render `children` full width without the title row (a record list; see `AnalyticsListPage`). */
  bare?: boolean;
  /** Shown while the current project loads: the page's own skeleton, so it appears in its final shape. */
  skeleton: ReactNode;
}

export function AnalyticsPage({ title, description, actions, children, className, bare, skeleton }: Readonly<AnalyticsPageProps>) {
  const { t } = useI18n();
  const { project, isLoading, isError, refetch } = useCurrentProject();

  if (isLoading) return <>{skeleton}</>;

  if (isError) {
    return (
      <DashboardPage title={title} description={description}>
        <ErrorState message={t.weldpanel.analytics.projectBar.loadFailed} onRetry={refetch} retryLabel={t.weldpanel.retry} />
      </DashboardPage>
    );
  }

  if (!project) {
    const tn = t.weldpanel.analytics.needProject;
    return (
      <DashboardPage title={title} description={description}>
        <EmptyState
          icon={ChartSpline}
          title={tn.title}
          description={tn.description}
          action={
            <Button asChild size="sm">
              <Link href="/weldpanel/projects">{tn.action}</Link>
            </Button>
          }
        />
      </DashboardPage>
    );
  }

  if (bare) return <>{children(project)}</>;

  return (
    <DashboardPage title={title} description={description} actions={actions} className={className}>
      {children(project)}
    </DashboardPage>
  );
}

/**
 * A WeldPanel record list: the page name goes in the breadcrumb, the list fills the page.
 * A report builder sets `inReports`, which puts Reports, where it is opened from, before its name.
 */
export function AnalyticsListPage({
  title,
  skeleton,
  inReports,
  children,
}: Readonly<{ title: string; skeleton: ReactNode; inReports?: boolean; children: (project: PanelProjectDto) => ReactNode }>) {
  const { t } = useI18n();
  useBreadcrumbs([
    { label: t.weldpanel.breadcrumb.home, href: '/weldpanel' },
    ...(inReports ? [{ label: t.weldpanel.analytics.reports.title, href: '/weldpanel/reports' }] : []),
    { label: title },
  ]);
  return (
    <AnalyticsPage title={title} skeleton={skeleton} bare>
      {children}
    </AnalyticsPage>
  );
}
