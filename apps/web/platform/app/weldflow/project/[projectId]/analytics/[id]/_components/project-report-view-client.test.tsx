import type { ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { toast } from 'sonner';

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/lib/router', () => ({ Link: () => null }));
vi.mock('@/app/weldflow/lib/api-client', () => ({ analyticsApi: { updateReport: vi.fn(), updateChartLayouts: vi.fn() } }));
vi.mock('@/hooks/queries/use-projects-queries', () => ({ useProjectAnalyticsChartsData: () => ({ data: {}, isLoading: false }) }));
vi.mock('@/app/weldflow/analytics/_components/analytics-chart', () => ({ AnalyticsChartView: () => null }));
vi.mock('@/components/analytics/chart-arrangement', async (original) => ({
  ...(await original<typeof import('@/components/analytics/chart-arrangement')>()),
  // Stands in for dragging a chart.
  ChartArrangementButtons: ({ onChange }: { onChange: () => void }) => <button onClick={onChange}>Move</button>,
}));
vi.mock('./report-header-actions', () => ({ ReportActionsMenu: () => null, ReportBackLink: () => null }));

import { analyticsApi } from '@/app/weldflow/lib/api-client';
import { ProjectReportViewClient } from './project-report-view-client';

type Props = ComponentProps<typeof ProjectReportViewClient>;
const copy = en.projects.analyticsReports;
const report = { id: 'rep_1', title: 'Hours', description: null } as Props['report'];
const charts = [{ id: 'ch_1', title: 'Per week', layout: { x: 0, y: 0, w: 6, h: 8 } }] as Props['charts'];

async function moveAndSave() {
  const user = userEvent.setup();
  render(
    <I18nProvider initialLanguage="en">
      <ProjectReportViewClient report={report} charts={charts} projectId="prj_1" />
    </I18nProvider>,
  );
  await user.click(screen.getByRole('button', { name: copy.edit }));
  await user.click(screen.getByRole('button', { name: 'Move' }));
  await user.click(screen.getByRole('button', { name: copy.saveLayout }));
}

describe('saving a report layout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(analyticsApi.updateReport).mockResolvedValue({ success: true } as never);
    vi.mocked(analyticsApi.updateChartLayouts).mockResolvedValue({ success: true } as never);
  });

  it('leaves edit mode once it is saved', async () => {
    await moveAndSave();
    await waitFor(() => expect(screen.queryByText(copy.editModeActive)).toBeNull());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(['updateReport', 'updateChartLayouts'] as const)('stays in edit mode and says so when %s fails', async (call) => {
    vi.mocked(analyticsApi[call]).mockResolvedValue({ success: false, error: 'No access' } as never);
    await moveAndSave();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('No access'));
    expect(screen.getByText(copy.editModeActive)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: copy.saveLayout })).toBeEnabled();
  });
});
