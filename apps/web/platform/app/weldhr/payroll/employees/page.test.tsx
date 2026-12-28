import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { ReactNode } from 'react';
import WeldHrPayrollEmployeesPage from './page';

vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({}), useNavigate: () => vi.fn() }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/components/panel-entity-list', () => import('@/components/panel-entity-list-test-mock'));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));
vi.mock('../components/payroll-ui', () => ({
  PayrollGate: ({ children }: { children: ReactNode }) => children,
  ReadinessBadge: ({ issues }: { issues: unknown[] }) => <span>{issues.length === 0 ? 'Ready' : `${issues.length} missing`}</span>,
}));
vi.mock('@/hooks/queries/use-weldhr-payroll-queries', () => ({
  useHrPayrollEmployers: () => ({ data: [] }),
  useHrPayrollEmployees: () => ({
    data: [
      {
        employeeId: 'emp_1',
        displayName: 'Anna de Vries',
        jobTitle: 'Baker',
        avatarUrl: null,
        profile: { employerId: 'er', payScheduleId: 'ps', status: 'active' },
        employerName: 'Acme B.V.',
        payScheduleName: 'Monthly',
        currentCompensation: { amount: '3000.00', currency: 'EUR', period: 'month' },
        issues: [],
      },
    ],
    isLoading: false,
    error: null,
  }),
}));

describe('WeldHrPayrollEmployeesPage', () => {
  it('repeats under the name what a narrow list has no columns for', () => {
    render(
      <I18nProvider initialLanguage="en">
        <WeldHrPayrollEmployeesPage />
      </I18nProvider>,
    );
    const cell = screen.getByTestId('row-emp_1').querySelector<HTMLElement>('[data-column="employee"]')!;
    expect(within(cell).getByText('Acme B.V. · Monthly')).toBeInTheDocument();
    expect(within(cell).getByText(/3[.,]000/)).toBeInTheDocument();
    expect(within(cell).getByText('Ready')).toBeInTheDocument();
  });
});
