import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrPayRun } from '@weldsuite/app-api-client/domains/weldhr-payroll';

const navigate = vi.hoisted(() => vi.fn());
const run = (extra: Record<string, unknown>) =>
  ({
    employerId: 'e1',
    employerName: 'Acme Studio',
    currency: 'EUR',
    kind: 'regular',
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    payDate: '2026-11-25',
    status: 'calculated',
    employeeCount: 12,
    totals: { netCents: 3456789 },
    issues: [],
    ...extra,
  }) as unknown as HrPayRun;
const runs = [
  run({ id: 'r1', issues: [{ severity: 'error', code: 'x' }] }),
  run({ id: 'r2', kind: 'correction', status: 'paid' }),
];

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({}), useNavigate: () => navigate }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true, isLoading: false }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/components/panel-entity-list', () => import('@/components/panel-entity-list-test-mock'));
vi.mock('@/hooks/queries/use-weldhr-payroll-queries', () => ({
  useHrPayRuns: () => ({ data: runs, isLoading: false, error: null }),
  useHrPayrollEmployers: () => ({ data: [] }),
}));
vi.mock('../components/start-run-dialog', () => ({ StartRunDialog: () => 'start a run' }));

import WeldHrPayrollRunsPage from './page';

const mount = () =>
  render(
    <I18nProvider initialLanguage="en">
      <WeldHrPayrollRunsPage />
    </I18nProvider>,
  );
const periodCell = (id: string) => screen.getByTestId(`row-${id}`).querySelector<HTMLElement>('[data-column="period"]')!;

describe('WeldHrPayrollRunsPage', () => {
  it('repeats under the period what a narrow list has no columns for (TASK-906)', () => {
    mount();
    const cell = periodCell('r1');
    expect(cell).toHaveTextContent('Acme Studio');
    expect(within(cell).getByText(/34[.,]567/)).toBeInTheDocument();
  });

  it('shows the issues until their column does, also where the other columns already show', () => {
    mount();
    expect(periodCell('r1').querySelector('[title]')!.closest('div')).toHaveClass('@min-[672px]:hidden');
    expect(periodCell('r2').querySelector('[title]')).toBeNull();
  });

  it('opens a run and starts a new one', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: 'open r1' }));
    expect(navigate).toHaveBeenCalledWith({ to: '/weldhr/payroll/runs/$runId', params: { runId: 'r1' } });
    await user.click(screen.getByRole('button', { name: en.weldhr.payroll.runs.newRun }));
    expect(screen.getByText('start a run')).toBeInTheDocument();
  });
});
