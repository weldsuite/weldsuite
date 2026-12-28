import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  settings: { employeeSelfClockIn: true, employeeLeaveRequests: false, employeeDeclarations: false },
  update: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: m.toastSuccess } }));
vi.mock('@/hooks/queries/use-weldhr-queries', () => ({
  useHrSettings: () => ({ data: m.settings, isLoading: false, error: null }),
  useUpdateHrSettings: () => ({ mutateAsync: m.update, isPending: false }),
}));
// The real bar slides in and out; here it is there or it isn't.
vi.mock('@weldsuite/ui/components/floating-save-bar', () => ({
  FloatingSaveBar: ({ dirty, onSave, onCancel }: { dirty: boolean; onSave: () => void; onCancel: () => void }) =>
    dirty ? (
      <div>
        <button type="button" onClick={onSave}>save</button>
        <button type="button" onClick={onCancel}>cancel</button>
      </div>
    ) : null,
}));

import { SelfServiceTab } from './self-service-tab';

const t = en.weldhr.settings.selfService;

function renderTab() {
  render(
    <I18nProvider initialLanguage="en">
      <SelfServiceTab />
    </I18nProvider>,
  );
  const [clockIn, leaveRequests] = screen.getAllByRole('switch');
  return { user: userEvent.setup(), clockIn, leaveRequests };
}

beforeEach(() => {
  m.update.mockReset().mockResolvedValue({});
  m.toastSuccess.mockReset();
});

describe('SelfServiceTab', () => {
  it('saves what was switched, and has nothing to save before that', async () => {
    const { user, leaveRequests } = renderTab();
    expect(screen.queryByText('save')).toBeNull();
    await user.click(leaveRequests);
    await user.click(screen.getByText('save'));
    await waitFor(() => expect(m.toastSuccess).toHaveBeenCalledWith(t.saved));
    expect(m.update).toHaveBeenCalledWith({ employeeSelfClockIn: true, employeeLeaveRequests: true, employeeDeclarations: false });
  });

  it('puts the switches back on cancel', async () => {
    const { user, clockIn } = renderTab();
    await user.click(clockIn);
    expect(clockIn).not.toBeChecked();
    await user.click(screen.getByText('cancel'));
    expect(clockIn).toBeChecked();
    expect(m.update).not.toHaveBeenCalled();
  });

  it('shows why saving failed', async () => {
    m.update.mockRejectedValue(new Error('Not allowed'));
    const { user, clockIn } = renderTab();
    await user.click(clockIn);
    await user.click(screen.getByText('save'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed');
  });
});
