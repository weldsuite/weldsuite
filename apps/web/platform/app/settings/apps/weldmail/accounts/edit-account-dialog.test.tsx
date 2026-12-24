import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const state = vi.hoisted(() => ({ mutate: vi.fn() }));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useUpdateMailAccount: () => ({ mutateAsync: state.mutate, isPending: false }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { EditAccountDialog } from './edit-account-dialog';

function open(defaultValues: { displayName?: string; keepTrash?: boolean }) {
  renderWithProviders(
    <EditAccountDialog
      open
      onOpenChange={() => undefined}
      accountId="acc_1"
      accountEmail="a@example.com"
      defaultValues={defaultValues}
    />,
  );
  return screen.getByRole('switch', { name: 'Keep mail in Trash and Spam' });
}

beforeAll(installPointerPolyfills);

beforeEach(() => {
  state.mutate.mockReset();
  state.mutate.mockResolvedValue({});
});

describe('keeping the mail in Trash and Spam', () => {
  it('is off until switched on', async () => {
    const user = userEvent.setup();
    const toggle = open({ displayName: 'Support' });
    expect(toggle).not.toBeChecked();
    await user.click(toggle);
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(state.mutate).toHaveBeenCalledWith({ id: 'acc_1', displayName: 'Support', keepTrash: true }),
    );
  });

  it('is left out of a save that did not change it', async () => {
    const user = userEvent.setup();
    expect(open({ displayName: 'Support', keepTrash: true })).toBeChecked();
    await user.type(screen.getByRole('textbox', { name: 'Display name' }), ' team');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(state.mutate).toHaveBeenCalledWith({ id: 'acc_1', displayName: 'Support team' }),
    );
  });

  it('can be switched for a mailbox without a display name', async () => {
    const user = userEvent.setup();
    await user.click(open({}));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.mutate).toHaveBeenCalledWith({ id: 'acc_1', keepTrash: true }));
  });

  it('still asks for a name when nothing else changed', async () => {
    const user = userEvent.setup();
    open({});
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a display name')).toBeInTheDocument();
    expect(state.mutate).not.toHaveBeenCalled();
  });
});
