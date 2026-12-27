import { useState } from 'react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const state = vi.hoisted(() => ({
  followUp: null as unknown,
  asked: vi.fn(),
  cancel: vi.fn(),
  set: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('@/hooks/queries/use-mail-queries', () => ({
  useThreadFollowUp: (...args: unknown[]) => {
    state.asked(...args);
    return { data: state.followUp };
  },
  useCancelMailFollowUp: () => ({ mutate: state.cancel, isPending: false }),
  useSetMailFollowUp: () => ({ mutateAsync: state.set }),
}));
vi.mock('sonner', () => ({ toast: state.toast }));
vi.mock('@/lib/i18n/provider', () => ({ useI18n: () => ({ t: en, locale: 'en' }) }));

import { installPointerPolyfills, renderWithProviders } from '@/app/weldbooks/banking/feeds/test-support';
import { useFollowUpAfterSend } from '../lib/use-follow-up-after-send';
import { FollowUpNotice } from './follow-up-notice';
import { FollowUpPicker } from './follow-up-picker';

const strings = en.mail.followUp;

beforeAll(installPointerPolyfills);

beforeEach(() => {
  state.followUp = null;
  state.asked.mockReset();
  state.cancel.mockReset();
  state.set.mockReset().mockResolvedValue({});
  state.toast.error.mockReset();
});

function Picker() {
  const [days, setDays] = useState<number | null>(null);
  return <FollowUpPicker days={days} onDaysChange={setDays} />;
}

describe('FollowUpPicker', () => {
  it('picks a number of days, says so on the button, and drops it again', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Picker />);
    await user.click(screen.getByRole('button', { name: strings.set }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'After 3 days' }));

    await user.click(await screen.findByRole('button', { name: 'Reminder after 3 days without a reply' }));
    expect(await screen.findByRole('menuitemradio', { name: 'After 3 days' })).toBeChecked();
    await user.click(screen.getByRole('menuitemradio', { name: strings.none }));
    expect(await screen.findByRole('button', { name: strings.set })).toBeInTheDocument();
  });
});

describe('FollowUpNotice', () => {
  it('is not there without a reminder', () => {
    renderWithProviders(<FollowUpNotice accountId="acc" threadId="thr" />);
    expect(state.asked).toHaveBeenCalledWith('acc', 'thr');
    expect(screen.queryByTestId('follow-up-notice')).not.toBeInTheDocument();
  });

  it('says when it comes and removes it, or says that failed', async () => {
    state.followUp = { id: 'mfu_1', remindAt: '2026-12-29T12:00:00.000Z' };
    state.cancel.mockImplementation((_id: string, options: { onError: () => void }) => options.onError());
    renderWithProviders(<FollowUpNotice accountId="acc" threadId="thr" />);
    expect(screen.getByTestId('follow-up-notice')).toHaveTextContent(/Dec 29, 2026.*if nobody replies/);
    await userEvent.setup().click(screen.getByRole('button', { name: strings.remove }));
    expect(state.cancel).toHaveBeenCalledWith('mfu_1', expect.anything());
    expect(state.toast.error).toHaveBeenCalledWith(strings.removeFailed);
  });
});

describe('useFollowUpAfterSend', () => {
  const after = () => renderHook(() => useFollowUpAfterSend()).result.current;

  it('does nothing when no reminder was asked for', async () => {
    await after()('msg_1', null);
    expect(state.set).not.toHaveBeenCalled();
  });

  it('counts the days from the scheduled time', async () => {
    const sentAt = new Date(Date.now() + 86_400_000);
    await after()('msg_1', 2, sentAt);
    const { messageId, remindAt } = state.set.mock.calls[0][0];
    expect(messageId).toBe('msg_1');
    // Two days in the user's own time zone, which a clock change can make an hour longer or shorter.
    expect(Math.abs(Date.parse(remindAt) - sentAt.getTime() - 2 * 86_400_000)).toBeLessThanOrEqual(3_600_000);
  });

  it('says the mail went out without its reminder when setting it fails', async () => {
    state.set.mockRejectedValue(new Error('no'));
    await after()('msg_1', 2);
    await waitFor(() => expect(state.toast.error).toHaveBeenCalledWith(strings.setFailed));
  });
});
