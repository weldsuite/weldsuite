import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { HrPayrollOverview } from '@weldsuite/app-api-client/domains/weldhr-payroll';

const env = vi.hoisted(() => ({ overview: {} as unknown, permissions: ['payroll:manage'] }));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useNavigate: () => vi.fn(),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: (p: string) => env.permissions.includes(p) }) }));
vi.mock('@/hooks/queries/use-weldhr-payroll-queries', () => ({
  useHrPayrollOverview: () => ({ data: env.overview, isLoading: false, error: null }),
  useCreateHrPayRun: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('../components/page-kit', () => ({ useHrBreadcrumbs: () => undefined }));
vi.mock('./components/payroll-ui', () => ({
  PayrollGate: ({ children }: { children: ReactNode }) => children,
  FilingStatusBadge: () => null,
  IssueList: () => null,
  RunStatusBadge: () => null,
}));

import WeldHrPayrollHomePage from './page';

function renderHome(setup: Partial<HrPayrollOverview['setup']>) {
  env.overview = {
    setup: { hasEmployer: false, hasSchedule: false, employeesOnPayroll: 0, employeesNotReady: 0, ...setup },
    employers: [],
    upcoming: [],
    filingsDue: [],
    recentRuns: [],
  };
  render(
    <I18nProvider initialLanguage="en">
      <WeldHrPayrollHomePage />
    </I18nProvider>,
  );
}

beforeEach(() => {
  env.permissions = ['payroll:manage'];
});

it('gives every open first-run step a button, whatever is still missing', () => {
  renderHome({});
  for (const name of ['Add schedule', 'Choose employees', 'Check readiness']) {
    expect(screen.getByRole('link', { name })).toBeInTheDocument();
  }
  expect(screen.getByRole('link', { name: 'Add schedule' })).toHaveAttribute('href', '/settings/apps/weldhr');
});

it('leaves out the settings steps for someone who cannot manage payroll', () => {
  env.permissions = [];
  renderHome({});
  expect(screen.queryByRole('link', { name: 'Add schedule' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Check readiness' })).toBeInTheDocument();
});

it.each([
  [1, '1 employee on payroll is not ready yet. See what is missing.'],
  [3, '3 employees on payroll are not ready yet. See what is missing.'],
])('counts who is not ready (%i)', (employeesNotReady, text) => {
  renderHome({ employeesOnPayroll: 4, employeesNotReady });
  expect(screen.getByText(text)).toBeInTheDocument();
});
