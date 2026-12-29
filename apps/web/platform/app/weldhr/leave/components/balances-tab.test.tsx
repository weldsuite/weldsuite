import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrLeaveBalance } from '@weldsuite/app-api-client/domains/weldhr';
import { BalancesTab } from './balances-tab';

const t = en.weldhr.leave.balances;

const mocks = vi.hoisted(() => ({ save: vi.fn(), balances: [] as unknown[] }));

vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrLeaveBalances: () => ({ data: mocks.balances, isLoading: false, error: null }),
  useSetHrLeaveAllowance: () => ({ mutateAsync: mocks.save, isPending: false }),
}));
vi.mock('../../components/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/shared')>()),
  EmployeePicker: ({ onChange }: { onChange: (id: string, label: string) => void }) => (
    <button onClick={() => onChange('emp_1', 'Anna de Vries')}>pick Anna</button>
  ),
}));

function balance(extra: Partial<HrLeaveBalance>): HrLeaveBalance {
  return {
    leaveTypeId: 'holiday',
    name: 'Holiday',
    color: null,
    isPaid: true,
    overAllowance: 'allow',
    allowance: 25,
    fullAllowance: 25,
    prorated: false,
    used: 5,
    pending: 0,
    remaining: 20,
    ...extra,
  };
}

const THIS_YEAR = new Date().getFullYear();

/** The balances of Anna, with the allowance box of `type` open. */
async function openBox(type: string) {
  const user = userEvent.setup();
  render(
    <I18nProvider initialLanguage="en">
      <BalancesTab />
    </I18nProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'pick Anna' }));
  await user.click(screen.getByRole('button', { name: `${t.editAllowance}: ${type}` }));
  return { user, box: screen.getByRole('textbox', { name: `${t.allowanceDays}: ${type}` }) };
}

const saveButton = () => screen.getByRole('button', { name: t.save });

beforeEach(() => {
  // jsdom has neither; Radix's Select calls both.
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => {};
  mocks.save.mockReset().mockResolvedValue(undefined);
  mocks.balances = [
    balance({}),
    balance({ leaveTypeId: 'parental', name: 'Parental leave', allowance: null, fullAllowance: null, remaining: null }),
  ];
});

describe('BalancesTab', () => {
  it('opens an unlimited allowance empty, and saves nothing when nothing was typed', async () => {
    const { user, box } = await openBox('Parental leave');
    expect(box).toHaveValue('');
    await user.click(saveButton());
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('takes the allowance away when the box is emptied, instead of saving 0', async () => {
    const { user, box } = await openBox('Holiday');
    await user.clear(box);
    await user.click(saveButton());
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith({ employeeId: 'emp_1', leaveTypeId: 'holiday', year: THIS_YEAR, days: null }),
    );
  });

  it('takes a decimal comma, and a real 0', async () => {
    const { user, box } = await openBox('Holiday');
    await user.clear(box);
    await user.type(box, '24,5{Enter}');
    await waitFor(() => expect(mocks.save).toHaveBeenLastCalledWith(expect.objectContaining({ days: 24.5 })));

    await user.click(screen.getByRole('button', { name: `${t.editAllowance}: Parental leave` }));
    await user.type(screen.getByRole('textbox'), '0{Enter}');
    await waitFor(() => expect(mocks.save).toHaveBeenLastCalledWith(expect.objectContaining({ leaveTypeId: 'parental', days: 0 })));
  });

  it('refuses what is no number of days', async () => {
    const { user, box } = await openBox('Holiday');
    await user.clear(box);
    await user.type(box, '400');
    expect(screen.getByText(t.invalidDays)).toBeInTheDocument();
    expect(saveButton()).toBeDisabled();
    await user.type(box, '{Enter}');
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('closes the box when the year changes, so it is not saved for the other year', async () => {
    const { user, box } = await openBox('Holiday');
    await user.clear(box);
    await user.type(box, '31');
    await user.click(screen.getByRole('combobox', { name: t.year }));
    await user.click(await screen.findByRole('option', { name: String(THIS_YEAR + 1) }));
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
