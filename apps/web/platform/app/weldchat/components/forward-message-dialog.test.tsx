import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { forward, createDm } = vi.hoisted(() => ({ forward: vi.fn(), createDm: vi.fn() }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useChannels: () => ({ data: { data: [{ id: 'ch_1', name: 'general' }] } }),
  useCreateDm: () => ({ mutateAsync: createDm }),
  useForwardMessage: () => ({ mutateAsync: forward, isPending: false }),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceMembers: () => ({
    data: { data: [{ userId: 'u_joris', name: 'Joris Bakker' }, { userId: 'u_jo', name: 'Jorinde Smit' }] },
  }),
}));
vi.mock('@/hooks/use-workspace-url', () => ({ useWorkspaceUrl: () => (path: string) => path }));
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));

import { I18nProvider } from '@weldsuite/i18n/provider';
import { ForwardMessageDialog } from './forward-message-dialog';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  createDm.mockResolvedValue({ data: { id: 'ch_dm' } });
  forward.mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const open = () =>
  render(
    <I18nProvider initialLanguage="en"><ForwardMessageDialog
      open
      onOpenChange={vi.fn()}
      messageContent="Hello"
      originalAuthor="Ann"
      messageId="msg_1"
      sourceChannelId="ch_1"
    /></I18nProvider>,
  );

it('types at once and picks a person with the arrow keys and Enter', async () => {
  const user = userEvent.setup();
  open();
  const field = screen.getByRole('combobox');
  await waitFor(() => expect(document.activeElement).toBe(field));

  await user.keyboard('Jori{ArrowDown}{ArrowDown}');
  expect(screen.getByRole('option', { name: 'Jorinde Smit' }).getAttribute('aria-selected')).toBe('true');
  await user.keyboard('{Enter}');
  expect(screen.queryByRole('option')).toBeNull();
  expect(screen.getByText('Jorinde Smit')).toBeTruthy();
  expect((field as HTMLInputElement).value).toBe('');
});

it('takes the best match on Enter alone', async () => {
  const user = userEvent.setup();
  open();
  await user.click(screen.getByRole('combobox'));
  await user.keyboard('Joris{Enter}');
  await user.click(screen.getByRole('button', { name: 'Forward' }));
  await waitFor(() => expect(forward).toHaveBeenCalledWith(expect.objectContaining({ targetChannelIds: ['ch_dm'] })));
  expect(createDm).toHaveBeenCalledWith({ userIds: ['u_joris'] });
});
