import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const env = vi.hoisted(() => ({
  push: vi.fn(),
  saveChart: vi.fn(),
  loading: false,
  search: '',
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: env.push }),
  useSearchParams: () => new URLSearchParams(env.search),
}));
vi.mock('@/hooks/queries/use-accounting-queries', () => ({
  useAccountingDashboard: () => ({ data: env.loading ? undefined : { data: {} }, isLoading: env.loading }),
}));
vi.mock('@/hooks/queries/use-weldbooks-dashboard-charts', () => ({
  useDashboardCharts: () => ({ charts: [], isLoading: false, saveChart: env.saveChart, isSaving: false }),
}));
// The preview draws Recharts; the page around it is what matters here.
vi.mock('../components/custom-chart-card', () => ({
  CustomChartBody: () => <div data-testid="preview" />,
  useChartHeading: () => ({ title: 'Revenue', info: 'Revenue booked in the ledger' }),
  useSourceLabels: () => ({}),
}));
vi.mock('../components/dashboard-series', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../components/dashboard-series')>()),
  dashboardTrend: () => [],
}));

import DashboardChartBuilderPage from './page';

const tb = en.accounting.dashboard.builder;

describe('the chart builder page', () => {
  beforeEach(() => {
    env.push.mockReset();
    env.saveChart.mockReset().mockResolvedValue(undefined);
    env.loading = false;
    env.search = '';
  });

  it('shows the preview above the settings, side by side only when the page itself is wide enough', () => {
    render(<DashboardChartBuilderPage />);
    const settings = screen.getByRole('complementary');
    // Full width by default, so a phone or a tablet next to the menu keeps every field in view.
    expect(settings).toHaveClass('w-full', '@3xl:w-[360px]');
    expect(settings.parentElement).toHaveClass('flex-col', '@3xl:flex-row');
    expect(settings.closest(String.raw`.\@container`)).not.toBeNull();
    expect(screen.getByTestId('preview').compareDocumentPosition(settings)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('saves the new chart and goes back to the dashboard', async () => {
    render(<DashboardChartBuilderPage />);
    await userEvent.type(screen.getAllByRole('textbox')[0], ' Turnover ');
    await userEvent.click(screen.getByRole('button', { name: tb.addChart }));
    await waitFor(() => expect(env.push).toHaveBeenCalledWith('/weldbooks/dashboard'));
    expect(env.saveChart).toHaveBeenCalledWith(expect.objectContaining({ title: 'Turnover' }));
  });

  it('says so when the chart to edit is gone', () => {
    env.search = 'chartId=gone';
    render(<DashboardChartBuilderPage />);
    expect(screen.getByText(tb.notFound)).toBeInTheDocument();
  });
});
