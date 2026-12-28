/**
 * An analysis page (Insights, Funnels, Retention, …) in the platform's flat layout: the standard
 * toolbar row across the page (the report actions on the left, the period and other controls on
 * the right), then the report, scrolling under it. With `sidebar` the report's setup sits in a
 * 400px column at the right of the page (below `lg` it covers the report, opened from a button in
 * the row), the date range (`dateRange`) at its top. The page name is in the breadcrumb (render it
 * in `AnalyticsListPage`) and in a heading for screen readers.
 */

import { useState, type ReactNode } from 'react';
import { SlidersHorizontal } from 'lucide-react';
import type { PanelDateRange } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { Button } from '@weldsuite/ui/components/button';
import { EditorPanelBody, EditorPanelCloseButton, EditorSidePanel } from '@weldsuite/ui/components/editor-side-panel';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { useCan } from '@weldsuite/permissions/react';
import { UnsavedChangesGuard } from '@/components/shared/unsaved-changes-guard';
import { useI18n } from '@/lib/i18n/provider';
import { isAnalysisPath, type AnalysisDraft } from '../lib/analysis-kinds';
import { ReportTypeSwitcher } from './analysis-kind-menu';
import { DateRangePicker } from './date-range-picker';
import { LabeledField } from './labeled-field';
import { useReportChanges } from './use-report-changes';
import type { SavedReportState } from './use-saved-report';

export interface ReportLayoutProps {
  /** The page name, for the screen-reader heading. */
  title: string;
  /**
   * A report builder's draft: puts the way back to Reports and the type
   * switcher (which takes the draft's events and filters along) before `actions`.
   */
  draft?: AnalysisDraft;
  /** What a report keeps besides its draft and period, such as the chart type. */
  view?: unknown;
  /** The report the builder was opened with: leaving with unsaved changes asks first. */
  saved?: SavedReportState;
  /** Save as report, Add to dashboard, Annotations: left of the row. */
  actions: ReactNode;
  /** Right of the row: the date range, and any other control of the whole report. */
  controls: ReactNode;
  /** The report's setup as a column at the right of the page, under its title. */
  sidebar?: { title: string; content: ReactNode };
  /** The report's period, at the top of the sidebar. */
  dateRange?: { value: PanelDateRange; onChange: (range: PanelDateRange) => void };
  children: ReactNode;
}

interface LeaveGuardProps extends Pick<ReportLayoutProps, 'draft' | 'view' | 'saved'> {
  period?: PanelDateRange;
}

/** Asks before a report with unsaved changes is left. */
function ReportLeaveGuard({ draft, view, saved, period }: Readonly<LeaveGuardProps>) {
  const canCreate = useCan('panel_reports:create');
  const canUpdate = useCan('panel_reports:update');
  const report = saved?.report;
  // On a new analysis the period is only a way of looking; a saved report keeps it.
  const changed = useReportChanges([draft, view, report ? period : null], saved?.applied ?? 0);
  if (!changed || !(canCreate || (report && canUpdate))) return null;
  return (
    <UnsavedChangesGuard
      dirty
      // Saving as a new report changes only the query. Another type of a new analysis takes its events and filters along.
      asksFor={(current, next) => current !== next && (report !== undefined || !isAnalysisPath(next.replace(/^\/w\/[^/]+/, '')))}
    />
  );
}

export function ReportLayout({ title, draft, view, saved, actions, controls, sidebar, dateRange, children }: Readonly<ReportLayoutProps>) {
  const { t } = useI18n();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const sidebarToggle = sidebar && (
    <Button type="button" size="sm" variant="outline" className="lg:hidden" onClick={() => setSidebarOpen(true)}>
      <SlidersHorizontal />
      {sidebar.title}
    </Button>
  );

  return (
    <div className="relative flex h-full overflow-hidden">
      {draft && <ReportLeaveGuard draft={draft} view={view} saved={saved} period={dateRange?.value} />}
      <div className="flex min-w-0 flex-1 flex-col">
        <h1 className="sr-only">{title}</h1>
        <ListToolbar
          wrapOnMobile
          leading={
            draft ? (
              <div className="flex min-w-0 items-center gap-2 max-md:flex-wrap">
                <ReportTypeSwitcher draft={draft} />
                <div className="h-5 w-px shrink-0 bg-border" aria-hidden="true" />
                {actions}
              </div>
            ) : (
              actions
            )
          }
          actionButtons={
            <>
              {sidebarToggle}
              {controls}
            </>
          }
        />
        <div className="flex-1 overflow-y-auto">
          <div className="container mx-auto grid max-w-[1600px] gap-6 p-6">{children}</div>
        </div>
      </div>
      {sidebar && (
        <EditorSidePanel open={sidebarOpen} aria-label={sidebar.title}>
          <div className="flex h-[53px] shrink-0 items-center justify-between border-b px-4">
            <h2 className="text-sm font-semibold">{sidebar.title}</h2>
            <div className="lg:hidden">
              <EditorPanelCloseButton onClick={() => setSidebarOpen(false)} />
            </div>
          </div>
          <EditorPanelBody>
            {dateRange && (
              <LabeledField label={t.weldpanel.analytics.range.label}>
                <DateRangePicker value={dateRange.value} onChange={dateRange.onChange} className="h-9 w-full justify-start" />
              </LabeledField>
            )}
            {sidebar.content}
          </EditorPanelBody>
        </EditorSidePanel>
      )}
    </div>
  );
}
