import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrPayrollEmployer } from '@weldsuite/app-api-client/domains/weldhr-payroll';
import { PayrollEmployersSection } from './employers-section';

const t = en.weldhr.payroll.settings.employers;
const common = en.weldhr.common;
const ROW_MENU = 'Open row actions';

const state = vi.hoisted(() => ({
  employers: undefined as unknown,
  isLoading: false,
  error: null as Error | null,
  update: vi.fn(),
  remove: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/hooks/queries/use-weldhr-payroll-queries', () => ({
  useHrPayrollEmployers: () => ({ data: state.employers, isLoading: state.isLoading, error: state.error }),
  useUpdateHrPayrollEmployer: () => ({ mutateAsync: state.update, isPending: false }),
  useDeleteHrPayrollEmployer: () => ({ mutateAsync: state.remove, isPending: false }),
}));
// The dialogs have their own tests; here only which employer they open with matters.
vi.mock('./employer-dialog', () => ({
  EmployerDialog: ({ employer }: { employer?: HrPayrollEmployer }) => (
    <div data-testid="employer-dialog">{employer ? employer.name : 'new'}</div>
  ),
}));
vi.mock('./employer-bank-dialog', () => ({
  EmployerBankDialog: ({ employer }: { employer: HrPayrollEmployer }) => <div data-testid="bank-dialog">{employer.name}</div>,
}));
vi.mock('./payroll-ui', () => ({
  IssueList: ({ issues }: { issues: unknown[] }) => <div data-testid="issues">{issues.length} issues</div>,
}));

function employer(over: Partial<HrPayrollEmployer> & { id: string }): HrPayrollEmployer {
  return {
    name: `Employer ${over.id}`,
    legalName: `Legal ${over.id} BV`,
    country: 'NL',
    currency: 'EUR',
    accountingEntityId: null,
    accountingEntityName: null,
    isActive: true,
    bank: null,
    employeeCount: 0,
    issues: [],
    ...over,
  } as HrPayrollEmployer;
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByRole('button', { name }).closest<HTMLElement>('div.group');
  if (!row) throw new Error(`No list row for ${name}`);
  return row;
}

function renderSection() {
  return render(
    <I18nProvider initialLanguage="en">
      <PayrollEmployersSection />
    </I18nProvider>,
  );
}

const bank = {
  accountHolder: 'Acme BV',
  ibanMasked: 'NL91 •••• 4300',
  accountNumberMasked: '•••• 6789',
} as HrPayrollEmployer['bank'];

beforeEach(() => {
  state.isLoading = false;
  state.error = null;
  state.update = vi.fn().mockResolvedValue({});
  state.remove = vi.fn().mockResolvedValue(undefined);
  state.toast.error.mockReset();
  state.employers = [
    employer({ id: 'e1', name: 'Acme', employeeCount: 4, accountingEntityName: 'Acme Books', bank, issues: [{}] as HrPayrollEmployer['issues'] }),
    employer({ id: 'e2', name: 'Acme US', country: 'US', isActive: false, bank }),
    employer({ id: 'e3', name: 'Bare', bank: { ...bank, accountHolder: null, ibanMasked: null } as HrPayrollEmployer['bank'] }),
    employer({ id: 'e4', name: 'NoBank' }),
  ];
});

describe('PayrollEmployersSection', () => {
  it('shows a loader while loading', () => {
    state.isLoading = true;
    renderSection();
    expect(screen.queryByText(t.title)).not.toBeInTheDocument();
  });

  it('keeps the table with headers and one line when empty, plus the load error', () => {
    state.employers = [];
    state.error = new Error('Server down');
    renderSection();
    expect(screen.getByText(t.empty)).toBeInTheDocument();
    expect(screen.getByText(t.salaryAccount)).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Server down');
    expect(screen.getAllByRole('button', { name: t.add })).toHaveLength(1);
  });

  it('renders no list when the employers are missing', () => {
    state.employers = undefined;
    renderSection();
    expect(screen.getByText(t.empty)).toBeInTheDocument();
  });

  it('shows country, status, counts, issues, entity and salary account', () => {
    renderSection();
    const acme = within(rowOf('Acme'));
    expect(acme.getByText(en.weldhr.payroll.country.NL)).toBeInTheDocument();
    expect(acme.getByText(/Legal e1 BV/)).toHaveTextContent('Employees: 4');
    expect(acme.getByTestId('issues')).toHaveTextContent('1 issues');
    expect(acme.getByText('Acme Books')).toBeInTheDocument();
    expect(acme.getByText('NL91 •••• 4300 · Acme BV')).toBeInTheDocument();

    const us = within(rowOf('Acme US'));
    expect(us.getByText(en.weldhr.payroll.country.US)).toBeInTheDocument();
    expect(us.getByText(t.inactive)).toBeInTheDocument();
    expect(us.getByText('•••• 6789 · Acme BV')).toBeInTheDocument();
    expect(us.getByText(t.notLinked)).toBeInTheDocument();

    expect(within(rowOf('Bare')).getByText('—')).toBeInTheDocument();
    expect(within(rowOf('NoBank')).getByText(t.noBank)).toBeInTheDocument();
  });

  it('opens the dialog for a new employer and for a row', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(screen.getByRole('button', { name: t.add }));
    expect(screen.getByTestId('employer-dialog')).toHaveTextContent('new');
    await user.click(screen.getByRole('button', { name: 'Acme' }));
    expect(screen.getByTestId('employer-dialog')).toHaveTextContent('Acme');
  });

  it('opens the editor and the salary account from the menu', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(within(rowOf('NoBank')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.edit }));
    expect(screen.getByTestId('employer-dialog')).toHaveTextContent('NoBank');

    await user.click(within(rowOf('NoBank')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: t.salaryAccount }));
    expect(screen.getByTestId('bank-dialog')).toHaveTextContent('NoBank');
  });

  it('deactivates an active employer and activates an inactive one', async () => {
    const user = userEvent.setup();
    renderSection();
    await user.click(within(rowOf('Acme')).getByRole('button', { name: ROW_MENU }));
    expect(screen.queryByRole('menuitem', { name: t.activate })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('menuitem', { name: t.deactivate }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'e1', isActive: false }));

    await user.click(within(rowOf('Acme US')).getByRole('button', { name: ROW_MENU }));
    expect(screen.queryByRole('menuitem', { name: t.deactivate })).not.toBeInTheDocument();
    await user.click(await screen.findByRole('menuitem', { name: t.activate }));
    await waitFor(() => expect(state.update).toHaveBeenCalledWith({ id: 'e2', isActive: true }));
  });

  it('toasts when switching the employer fails', async () => {
    const user = userEvent.setup();
    state.update = vi.fn().mockRejectedValue(new Error('Nope'));
    renderSection();
    await user.click(within(rowOf('Acme')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: t.deactivate }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('Nope'));
  });

  it('deletes after confirming, and toasts a failure', async () => {
    const user = userEvent.setup();
    state.remove = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Has runs'));
    renderSection();
    await user.click(within(rowOf('Acme')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.delete }));
    let dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(t.deleteDescription.replace('{name}', 'Acme'));
    fireEvent.click(within(dialog).getByRole('button', { name: common.delete }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('e1'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(within(rowOf('NoBank')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.delete }));
    dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: common.delete }));
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith('Has runs'));
  });
});
