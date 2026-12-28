import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrDepartment } from '@weldsuite/app-api-client/domains/weldhr';
import { DepartmentsTab } from './departments-tab';

const t = en.weldhr.settings.departments;

const state = vi.hoisted(() => ({
  canManage: true,
  departments: undefined as unknown,
  isLoading: false,
  error: null as Error | null,
  remove: vi.fn(),
}));

vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => state.canManage }) }));
vi.mock('./color-field', () => ({ ColorField: () => <div data-testid="color-field" /> }));
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrDepartments: () => ({ data: state.departments, isLoading: state.isLoading, error: state.error }),
  // The head picker in the dialog.
  useHrEmployees: () => ({ data: { data: [] }, isLoading: false }),
  useCreateHrDepartment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateHrDepartment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteHrDepartment: () => ({ mutateAsync: state.remove, isPending: false }),
}));

function department(over: Partial<HrDepartment> & { id: string }): HrDepartment {
  return {
    name: `Dept ${over.id}`,
    description: null,
    parentId: null,
    headEmployeeId: null,
    headEmployeeName: null,
    color: null,
    employeeCount: 0,
    ...over,
  } as HrDepartment;
}

/** The list row of a department, found through its click target (the row opens the editor). */
function rowOf(name: string): HTMLElement {
  const row = screen.getByRole('button', { name }).closest<HTMLElement>('div.group');
  if (!row) throw new Error(`No list row for ${name}`);
  return row;
}

function renderTab() {
  return render(
    <I18nProvider initialLanguage="en">
      <DepartmentsTab />
    </I18nProvider>,
  );
}

beforeEach(() => {
  state.remove.mockReset();
  state.canManage = true;
  state.isLoading = false;
  state.error = null;
  state.departments = [
    department({ id: 'd_sales', name: 'Sales', headEmployeeId: 'emp_1', headEmployeeName: 'Anna de Vries', employeeCount: 4 }),
    department({ id: 'd_ops', name: 'Operations', headEmployeeId: 'emp_gone', parentId: 'd_sales', description: 'Keeps things running' }),
    department({ id: 'd_none', name: 'Support' }),
  ];
});

describe('DepartmentsTab', () => {
  it('shows the head by the name the department came with', () => {
    renderTab();
    expect(within(rowOf('Sales')).getByText('Anna de Vries')).toBeInTheDocument();
  });

  it('says Assigned for a head whose record is gone, and a dash for no head', () => {
    renderTab();
    expect(within(rowOf('Operations')).getByText(t.headAssigned)).toBeInTheDocument();
    expect(within(rowOf('Support')).getAllByText('—').length).toBeGreaterThan(0);
  });

  it('shows the parent department and the description', () => {
    renderTab();
    const row = within(rowOf('Operations'));
    expect(row.getByText('Keeps things running')).toBeInTheDocument();
    expect(row.getAllByText(/Sales/).length).toBeGreaterThan(0);
    expect(within(rowOf('Sales')).getByText('4')).toBeInTheDocument();
  });

  it('searches by name and description', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.type(screen.getByPlaceholderText(t.name), 'running');
    expect(rowOf('Operations')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sales' })).not.toBeInTheDocument();
  });

  it('shows loading, error and the empty table with one line', () => {
    state.isLoading = true;
    const first = renderTab();
    expect(screen.queryByText(t.emptyTitle)).not.toBeInTheDocument();
    first.unmount();

    state.isLoading = false;
    state.error = new Error('Server down');
    const second = renderTab();
    expect(screen.getByRole('alert')).toHaveTextContent('Server down');
    second.unmount();

    state.error = null;
    state.departments = undefined;
    renderTab();
    expect(screen.getByText(t.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(t.name)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: t.add })).toHaveLength(1);
  });

  it('opens the department dialog from Add', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: t.add }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('opens the department dialog from Edit', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: 'Sales' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByDisplayValue('Sales')).toBeInTheDocument();
  });

  it('has no add, edit or delete without permission', () => {
    state.canManage = false;
    renderTab();
    expect(screen.queryByRole('button', { name: t.add })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sales' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open row actions' })).not.toBeInTheDocument();
  });

  describe('deleting', () => {
    async function openDelete(name: string) {
      const user = userEvent.setup();
      renderTab();
      await user.click(within(rowOf(name)).getByRole('button', { name: 'Open row actions' }));
      await user.click(await screen.findByRole('menuitem', { name: en.weldhr.common.delete }));
      const dialog = await screen.findByRole('dialog');
      return { user, dialog, confirm: within(dialog).getByRole('button', { name: en.weldhr.common.delete }) };
    }

    it('says where the sub-departments go, deletes and closes', async () => {
      state.remove.mockResolvedValue({});
      const { user, dialog, confirm } = await openDelete('Sales');
      expect(dialog).toHaveTextContent(t.deleteTitle);
      expect(dialog).toHaveTextContent('Sales');
      await user.click(confirm);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(state.remove).toHaveBeenCalledWith('d_sales');
    });

    it('keeps the question open with the reason when it fails', async () => {
      state.remove.mockRejectedValue(new Error('Still has employees'));
      const { user, dialog, confirm } = await openDelete('Support');
      await user.click(confirm);
      expect(await within(dialog).findByRole('alert')).toHaveTextContent('Still has employees');
      expect(screen.getByRole('dialog')).toBeInTheDocument();
    });
  });
});
