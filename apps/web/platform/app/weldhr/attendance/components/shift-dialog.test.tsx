import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { HrAbsence, HrLeaveRequest, HrShift } from '@weldsuite/app-api-client/domains/weldhr';
import { setHrFormatLocale } from '../../components/shared';
import { ShiftDialog } from './shift-dialog';

const t = en.weldhr.attendance.schedule;

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  shifts: [] as unknown[],
  leave: [] as unknown[],
  absences: [] as unknown[],
  permissions: new Set<string>(),
  leaveOptions: undefined as unknown,
}));

vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: (p: string) => mocks.permissions.has(p) }) }));
vi.mock('@/app/weldcalendar/lib/calendar-format', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/weldcalendar/lib/calendar-format')>()),
  useTimeFormat: () => '24h',
}));
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useCreateHrShift: () => ({ mutateAsync: mocks.create, isPending: false }),
  useUpdateHrShift: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useHrShifts: () => ({ data: mocks.shifts }),
  useHrLeaveRequests: (_params: unknown, options: unknown) => {
    mocks.leaveOptions = options;
    return { data: mocks.leave };
  },
  useAllHrAbsences: () => ({ data: { data: mocks.absences } }),
}));
vi.mock('../../components/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/shared')>()),
  EmployeePicker: () => null,
  CompanyPicker: () => null,
}));

const at = (day: number, hour: number) => new Date(2026, 10, day, hour).toISOString();
const shift = (id: string, start: string, end: string, employeeId = 'e1') =>
  ({ id, employeeId, employeeName: 'Emma', startsAt: start, endsAt: end }) as HrShift;

/** A new shift for Emma on Wednesday 18 November, 09:00–17:00. */
function renderDialog(existing?: HrShift) {
  const onClose = vi.fn();
  render(
    <I18nProvider initialLanguage="en">
      <ShiftDialog
        defaultEmployeeId="e1"
        defaultDate="2026-11-18"
        shift={existing}
        onClose={onClose}
      />
    </I18nProvider>,
  );
  return onClose;
}

beforeAll(() => setHrFormatLocale('en-GB'));
afterAll(() => setHrFormatLocale(undefined));
beforeEach(() => {
  mocks.create.mockReset().mockResolvedValue({});
  mocks.shifts = [];
  mocks.leave = [];
  mocks.absences = [];
  mocks.permissions = new Set(['leave:read', 'absences:read']);
});

describe('ShiftDialog', () => {
  it('says nothing when the person is free', () => {
    // The day before, a shift that ends when this one starts, and someone else's.
    mocks.shifts = [shift('s1', at(17, 9), at(17, 17)), shift('s2', at(18, 6), at(18, 9)), shift('s3', at(18, 9), at(18, 17), 'e2')];
    mocks.leave = [{ id: 'l1', employeeId: 'e1', status: 'approved', startDate: '2026-11-19', endDate: '2026-11-20' }];
    renderDialog();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('warns that the person is sick or on leave, and still plans the shift', async () => {
    mocks.leave = [
      { id: 'l1', employeeId: 'e1', status: 'approved', leaveTypeName: 'Holiday', startDate: '2026-11-18', endDate: '2026-11-20' } as HrLeaveRequest,
    ];
    mocks.absences = [{ id: 'a1', employeeId: 'e1', startDate: '2026-11-12', endDate: null } as HrAbsence];
    const onClose = renderDialog();
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Holiday: 18 Nov 2026 – 20 Nov 2026');
    expect(status).toHaveTextContent('Sick: 12 Nov 2026 – no end date yet');

    await userEvent.setup().click(screen.getByRole('button', { name: t.form.create }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalled();
  });

  it('names another shift of the person at the same time, a night shift from the day before included', () => {
    mocks.shifts = [shift('s1', at(17, 22), at(18, 10)), shift('s2', at(18, 16), at(18, 20))];
    renderDialog();
    expect(screen.getByRole('status')).toHaveTextContent('17 Nov 2026, 22:00 – 10:00');
    expect(screen.getByRole('status')).toHaveTextContent('18 Nov 2026, 16:00 – 20:00');
  });

  it('does not count the shift being edited as an overlap', () => {
    const existing = shift('s1', at(18, 9), at(18, 17));
    mocks.shifts = [existing];
    renderDialog(existing);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('asks for leave only when the member may read it', () => {
    mocks.permissions = new Set();
    renderDialog();
    expect(mocks.leaveOptions).toEqual({ enabled: false });
  });
});
