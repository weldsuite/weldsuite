import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const env = vi.hoisted(() => ({ push: vi.fn(), pending: false }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: env.push }), useSearchParams: () => new URLSearchParams('reportId=rep_1') }));
vi.mock('@/hooks/queries/use-helpdesk-queries', () => ({
  useCreateAnalyticsChart: () => ({ mutate: vi.fn(), isPending: env.pending }),
  useAnalyticsChartPreview: () => ({ data: [], isLoading: false }),
}));
vi.mock('../[id]/_components/report-view-client', () => ({ renderChart: () => null, displayPoints: () => [] }));

import HelpdeskAnalyticsBuilderPage from './page';

const show = () =>
  render(
    <I18nProvider initialLanguage="en">
      <HelpdeskAnalyticsBuilderPage />
    </I18nProvider>,
  );

beforeEach(() => {
  env.pending = false;
  vi.clearAllMocks();
});

it('has Close and Add Chart after the settings, and adds nothing without a metric', () => {
  show();
  const add = screen.getByRole('button', { name: 'Add Chart' });
  expect(add).toBeDisabled();
  expect(screen.getByLabelText('Title').compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(env.push).toHaveBeenCalledWith('/welddesk/reports/custom');
});

it('says that it is adding the chart', () => {
  env.pending = true;
  show();
  expect(screen.queryByRole('button', { name: 'Add Chart' })).toBeNull();
});
