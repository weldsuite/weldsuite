import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({ offered: { value: false }, status: 'draft', cancel: vi.fn() }));

vi.mock('@/lib/telephony/porting', () => ({
  get NUMBER_PORTING_OFFERED() {
    return mocks.offered.value;
  },
}));
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ id: 'port_1' }),
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@/hooks/use-porting', () => ({
  usePortingOrder: () => ({
    data: { id: 'port_1', phoneNumber: '+31301111111', status: mocks.status, createdAt: '2026-12-01T10:00:00.000Z' },
    isLoading: false,
  }),
  useRefreshPortingOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCancelPortingOrder: () => ({ mutateAsync: mocks.cancel, isPending: false }),
}));

import PortStatusPage from './status-page';

afterEach(() => {
  cleanup();
  mocks.offered.value = false;
});

describe('PortStatusPage resume', () => {
  it('offers no Resume for a draft while porting is hidden, but still lets it be cancelled', () => {
    render(<PortStatusPage />);
    expect(screen.queryByText(en.porting.resume)).toBeNull();
    expect(screen.getByText(en.porting.cancel)).toBeTruthy();
  });

  it('offers Resume for a draft once porting is offered', () => {
    mocks.offered.value = true;
    render(<PortStatusPage />);
    expect(screen.getByText(en.porting.resume)).toBeTruthy();
  });

  it('cancels the order only once confirmed', async () => {
    const user = userEvent.setup();
    render(<PortStatusPage />);
    await user.click(screen.getByRole('button', { name: en.porting.cancel }));
    await screen.findByRole('dialog', { name: en.porting.cancelConfirm });
    await user.click(screen.getByRole('button', { name: en.common.actions.back }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mocks.cancel).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: en.porting.cancel }));
    await user.click(await screen.findByRole('button', { name: en.common.actions.confirm }));
    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith('port_1'));
  });
});
