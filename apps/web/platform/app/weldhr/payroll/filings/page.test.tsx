import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { HrPayrollFiling } from '@weldsuite/app-api-client/domains/weldhr-payroll';

const filing = (extra: Record<string, unknown>) =>
  ({
    employerId: 'e1',
    employerName: 'Acme Studio',
    country: 'NL',
    kind: 'nl_loonaangifte',
    state: null,
    periodStart: '2026-11-01',
    periodEnd: '2026-11-30',
    dueDate: '2026-12-31',
    status: 'ready',
    amountDue: '12345.67',
    issues: [],
    paymentReference: '1234567890123456',
    fileName: null,
    generatedAt: null,
    canSubmit: false,
    ...extra,
  }) as unknown as HrPayrollFiling;
const filings = [filing({ id: 'f1' }), filing({ id: 'f2', status: 'submitted', dueDate: null, paymentReference: null })];

vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true, isLoading: false }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: () => undefined }));
vi.mock('@/components/panel-entity-list', () => import('@/components/panel-entity-list-test-mock'));
vi.mock('@/hooks/queries/use-weldhr-payroll-queries', () => {
  const mutation = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useHrPayrollFilings: () => ({ data: filings, isLoading: false, error: null }),
    useHrPayrollEmployers: () => ({ data: [] }),
    useDownloadHrPayrollFilingFile: mutation,
    useRefreshHrPayrollFilingStatus: mutation,
    useSubmitHrPayrollFiling: mutation,
  };
});
vi.mock('../lib/use-generate-filing', () => ({ useGenerateFiling: () => vi.fn() }));
vi.mock('../components/filing-sheet', () => ({ FilingSheet: ({ filing: open }: { filing: HrPayrollFiling }) => `details ${open.id}` }));
vi.mock('../components/mark-filed-dialog', () => ({ MarkFiledDialog: () => null }));

import WeldHrPayrollFilingsPage from './page';

const mount = () =>
  render(
    <I18nProvider initialLanguage="en">
      <WeldHrPayrollFilingsPage />
    </I18nProvider>,
  );
const mainCell = (id: string) => within(screen.getByTestId(`row-${id}`).querySelector<HTMLElement>('[data-column="kind"]')!);

describe('WeldHrPayrollFilingsPage', () => {
  it('repeats under the name what a narrow list has no columns for (TASK-906)', () => {
    mount();
    const cell = mainCell('f1');
    expect(cell.getByText(/Acme Studio/)).toBeInTheDocument();
    expect(cell.getByText(/12[.,]345/)).toBeInTheDocument();
    // Its column is the last to appear, so this copy is the last to go.
    expect(cell.getByText('1234567890123456')).toHaveClass('@min-[1152px]:hidden');
    expect(mainCell('f2').queryByText('1234567890123456')).not.toBeInTheDocument();
  });

  it('opens the details of a filing', async () => {
    const user = userEvent.setup();
    mount();
    await user.click(screen.getByRole('button', { name: 'open f2' }));
    expect(screen.getByText('details f2')).toBeInTheDocument();
  });
});
