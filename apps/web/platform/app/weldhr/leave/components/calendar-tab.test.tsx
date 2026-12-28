import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { HrLeaveRequest } from '@weldsuite/app-api-client/domains/weldhr';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { CalendarTab } from './calendar-tab';

const mocks = vi.hoisted(() => ({ requests: [] as unknown[], locale: 'en' }));

vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrLeaveRequests: () => ({ data: mocks.requests, isLoading: false, error: null }),
}));
vi.mock('@weldsuite/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/i18n')>()),
  getLocale: () => mocks.locale,
}));

function renderTab() {
  render(
    <I18nProvider initialLanguage="en">
      <CalendarTab />
    </I18nProvider>,
  );
}

/** Leave on the 15th of this month. */
function leave(id: string, employeeName: string, extra: Partial<HrLeaveRequest> = {}): HrLeaveRequest {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-15`;
  return {
    id,
    employeeId: id,
    employeeName,
    leaveTypeId: 'holiday',
    leaveTypeName: 'Holiday',
    leaveTypeColor: null,
    startDate: day,
    endDate: day,
    status: 'approved',
    ...extra,
  } as HrLeaveRequest;
}

beforeEach(() => {
  mocks.requests = [];
  mocks.locale = 'en';
});

describe('CalendarTab', () => {
  // The app's language, not the browser's.
  it.each(['en', 'nl'] as const)('labels the Monday-first columns Monday to Sunday in the app language (%s)', (locale) => {
    mocks.locale = locale;
    renderTab();
    const expected = Array.from({ length: 7 }, (_, i) =>
      // 5–11 October 2026 runs Monday to Sunday.
      new Date(2026, 9, 5 + i).toLocaleDateString(getIntlLocale(locale), { weekday: 'short' }),
    );
    expect(expected[0]).toBe(locale === 'nl' ? 'ma' : 'Mon');
    const headers = expected.map((label) => screen.getAllByText(label)[0]!);
    // In document order, first column first.
    for (let i = 1; i < headers.length; i++) {
      expect(headers[i - 1]!.compareDocumentPosition(headers[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(headers[0]!.parentElement!.firstElementChild).toBe(headers[0]);
  });

  it('opens everyone who is off that day from "+N more"', async () => {
    mocks.requests = [
      leave('1', 'Anna'),
      leave('2', 'Bram'),
      leave('3', 'Chloé'),
      leave('4', 'Daan', { leaveTypeName: 'Parental leave' }),
      leave('5', 'Eva', { status: 'pending' }),
    ];
    renderTab();
    expect(screen.queryByText('Daan')).not.toBeInTheDocument();

    await userEvent.setup().click(screen.getByRole('button', { name: /^\+2 more, .*15/ }));
    const list = within(await screen.findByRole('dialog'));
    expect(list.getAllByRole('listitem')).toHaveLength(5);
    expect(list.getByText('Daan')).toBeInTheDocument();
    expect(list.getByText('Parental leave')).toBeInTheDocument();
    expect(list.getByText('Holiday · requested')).toBeInTheDocument();
  });
});
