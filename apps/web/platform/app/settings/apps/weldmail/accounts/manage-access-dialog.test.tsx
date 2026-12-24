import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({
  assign: vi.fn(),
  reset: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: mocks.success, error: mocks.error } }));
vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useAssignMailAccountUsers: () => ({ mutateAsync: mocks.assign, isPending: false }),
}));
vi.mock('@/app/weldmail/components/mail-access-picker', () => ({
  MailAccessPicker: () => null,
  useMailAccessSelection: () => ({
    reset: mocks.reset,
    resolve: () => ({ isShared: true, assignedUserIds: [] }),
  }),
}));

import { ManageAccessDialog } from './manage-access-dialog';

const words = en.settings.weldmail.manageAccess;

async function save() {
  const onOpenChange = vi.fn();
  render(
    <ManageAccessDialog
      open
      onOpenChange={onOpenChange}
      accountId="mail_1"
      accountEmail="anna@example.com"
      defaultIsShared={false}
      defaultAssignedUserIds={[]}
    />,
  );
  await userEvent.setup().click(screen.getByRole('button', { name: words.save }));
  return onOpenChange;
}

describe('ManageAccessDialog', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves who has the mailbox and closes', async () => {
    mocks.assign.mockResolvedValue({});
    const onOpenChange = await save();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.assign).toHaveBeenCalledWith({
      id: 'mail_1',
      isShared: true,
      assignedUserIds: [],
    });
  });

  it("stays open with the API's words when the plan has no room", async () => {
    const message = "Shared mailboxes aren't included in your plan.";
    mocks.assign.mockRejectedValue(
      new ApiError('Request failed', 403, { error: { code: 'PLAN_LIMIT_REACHED', message } }),
    );
    const onOpenChange = await save();
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(message));
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('uses its own words for any other failure', async () => {
    mocks.assign.mockRejectedValue(new Error('offline'));
    await save();
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith(words.messages.updateFailed));
  });
});
