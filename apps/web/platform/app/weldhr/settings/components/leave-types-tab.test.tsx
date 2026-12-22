import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrLeaveType } from '@weldsuite/app-api-client/domains/weldhr';
import { LeaveTypesTab } from './leave-types-tab';

const t = en.weldhr.settings.leaveTypes;
const common = en.weldhr.common;
const ROW_MENU = 'Open row actions';

const state = vi.hoisted(() => ({
  canManage: true,
  leaveTypes: undefined as unknown,
  isLoading: false,
  error: null as Error | null,
  includeInactiveArgs: [] as unknown[],
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => state.canManage }) }));
vi.mock('./color-field', () => ({ ColorField: () => <div data-testid="color-field" /> }));
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrLeaveTypes: (includeInactive: boolean) => {
    state.includeInactiveArgs.push(includeInactive);
    return { data: state.leaveTypes, isLoading: state.isLoading, error: state.error };
  },
  useCreateHrLeaveType: () => ({ mutateAsync: state.create, isPending: false }),
  useUpdateHrLeaveType: () => ({ mutateAsync: state.update, isPending: false }),
  useDeleteHrLeaveType: () => ({ mutateAsync: state.remove, isPending: false }),
}));

function leaveType(over: Partial<HrLeaveType> & { id: string }): HrLeaveType {
  return {
    name: `Type ${over.id}`,
    color: null,
    isPaid: true,
    requiresApproval: true,
    defaultAllowanceDays: null,
    overAllowance: 'allow',
    isActive: true,
    ...over,
  };
}

function rowOf(name: string): HTMLElement {
  const row = screen.getByRole('button', { name }).closest<HTMLElement>('div.group');
  if (!row) throw new Error(`No list row for ${name}`);
  return row;
}

function renderTab() {
  return render(
    <I18nProvider initialLanguage="en">
      <LeaveTypesTab />
    </I18nProvider>,
  );
}

beforeEach(() => {
  state.canManage = true;
  state.isLoading = false;
  state.error = null;
  state.includeInactiveArgs = [];
  state.create = vi.fn().mockResolvedValue({});
  state.update = vi.fn().mockResolvedValue({});
  state.remove = vi.fn().mockResolvedValue({ data: { archived: false } });
  state.toast.info.mockReset();
  state.leaveTypes = [
    leaveType({ id: 'lt_holiday', name: 'Holiday', defaultAllowanceDays: 25, overAllowance: 'block', color: '#00aa00' }),
    leaveType({ id: 'lt_sick', name: 'Sick', isPaid: false, requiresApproval: false }),
    leaveType({ id: 'lt_old', name: 'Old', isActive: false, defaultAllowanceDays: 1 }),
  ];
});

describe('LeaveTypesTab', () => {
  it('shows each column of a leave type', () => {
    renderTab();
    const holiday = within(rowOf('Holiday'));
    expect(holiday.getByText('25 days/year')).toBeInTheDocument();
    expect(holiday.getByText(t.blocksOverAllowance)).toBeInTheDocument();
    expect(within(rowOf('Sick')).getByText(t.unlimited)).toBeInTheDocument();
    expect(within(rowOf('Sick')).getAllByText(common.no)).toHaveLength(2);
    expect(within(rowOf('Old')).getByText('1 day/year')).toBeInTheDocument();
    expect(screen.getByText(t.active)).toBeInTheDocument();
    expect(screen.getByText(t.inactive)).toBeInTheDocument();
  });

  it('searches by name', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.type(screen.getByPlaceholderText(t.name), 'sic');
    expect(screen.getByRole('button', { name: 'Sick' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Holiday' })).not.toBeInTheDocument();
  });

  it('asks for the inactive ones when the switch is on', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('switch'));
    expect(state.includeInactiveArgs).toContain(true);
  });

  it('shows loading, an error, and the empty table with one line', () => {
    state.isLoading = true;
    const first = renderTab();
    expect(screen.queryByText(t.name)).not.toBeInTheDocument();
    first.unmount();

    state.isLoading = false;
    state.error = new Error('Server down');
    const second = renderTab();
    expect(screen.getByRole('alert')).toHaveTextContent('Server down');
    second.unmount();

    state.error = null;
    state.leaveTypes = [];
    renderTab();
    expect(screen.getByText(t.emptyTitle)).toBeInTheDocument();
    expect(screen.getByText(t.requiresApproval)).toBeInTheDocument();
  });

  it('has no add, edit or menu without permission', () => {
    state.canManage = false;
    renderTab();
    expect(screen.queryByRole('button', { name: t.add })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Holiday' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: ROW_MENU })).not.toBeInTheDocument();
  });

  it('creates a leave type with an allowance that blocks going over', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: t.add }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: common.save })).toBeDisabled();
    expect(within(dialog).queryByLabelText(t.blockOverAllowance)).not.toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(t.name), 'Parental');
    await user.type(within(dialog).getByLabelText(t.allowance), '10');
    await user.click(await within(dialog).findByLabelText(t.blockOverAllowance));
    await user.click(within(dialog).getByLabelText(t.paid));
    await user.click(within(dialog).getByLabelText(t.requiresApproval));
    await user.click(within(dialog).getByLabelText(t.active));
    await user.click(within(dialog).getByRole('button', { name: common.save }));
    await waitFor(() =>
      expect(state.create).toHaveBeenCalledWith({
        name: 'Parental',
        color: null,
        isPaid: false,
        requiresApproval: false,
        defaultAllowanceDays: 10,
        overAllowance: 'block',
        isActive: false,
      }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('shows the error when saving fails, and cancels', async () => {
    const user = userEvent.setup();
    state.create = vi.fn().mockRejectedValue(new Error('Name taken'));
    renderTab();
    await user.click(screen.getByRole('button', { name: t.add }));
    const dialog = await screen.findByRole('dialog');
    await user.type(within(dialog).getByLabelText(t.name), 'Parental');
    await user.click(within(dialog).getByRole('button', { name: common.save }));
    expect(await within(dialog).findByText('Name taken')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: common.cancel }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('updates a leave type from the row click', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(screen.getByRole('button', { name: 'Holiday' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(t.editTitle)).toBeInTheDocument();
    expect(within(dialog).getByDisplayValue('25')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: common.save }));
    await waitFor(() =>
      expect(state.update).toHaveBeenCalledWith({
        id: 'lt_holiday',
        name: 'Holiday',
        color: '#00aa00',
        isPaid: true,
        requiresApproval: true,
        defaultAllowanceDays: 25,
        overAllowance: 'block',
        isActive: true,
      }),
    );
  });

  it('opens the editor from the row menu', async () => {
    const user = userEvent.setup();
    renderTab();
    await user.click(within(rowOf('Sick')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.edit }));
    expect(within(await screen.findByRole('dialog')).getByDisplayValue('Sick')).toBeInTheDocument();
  });

  it('deletes after confirming, and says when it was archived instead', async () => {
    const user = userEvent.setup();
    state.remove = vi.fn().mockResolvedValue({ data: { archived: true } });
    renderTab();
    await user.click(within(rowOf('Sick')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.delete }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(t.deleteTitle);
    fireEvent.click(within(dialog).getByRole('button', { name: common.delete }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledWith('lt_sick'));
    await waitFor(() => expect(state.toast.info).toHaveBeenCalledWith(t.archivedInstead.replace('{name}', 'Sick')));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });

  it('deletes without a notice, and shows the error when it fails', async () => {
    const user = userEvent.setup();
    state.remove = vi.fn().mockResolvedValueOnce({ data: { archived: false } }).mockRejectedValueOnce(new Error('In use'));
    renderTab();
    await user.click(within(rowOf('Sick')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.delete }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: common.delete }));
    await waitFor(() => expect(state.remove).toHaveBeenCalledTimes(1));
    expect(state.toast.info).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    await user.click(within(rowOf('Holiday')).getByRole('button', { name: ROW_MENU }));
    await user.click(await screen.findByRole('menuitem', { name: common.delete }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: common.delete }));
    expect(await screen.findByText('In use')).toBeInTheDocument();
  });
});
