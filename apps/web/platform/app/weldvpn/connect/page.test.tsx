/**
 * The page a waiting computer opens. A wrong confirmation lets a stranger's
 * computer into the office, so the code and the computer's name are shown
 * first, and only someone who manages WeldVPN is asked about gateways.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';

const state = vi.hoisted(() => ({
  canManage: false,
  waiting: {} as { isPending?: boolean; data?: { name: string }; error?: unknown },
  approve: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({ Link: ({ children }: { children: React.ReactNode }) => <a href="/weldvpn">{children}</a> }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => state.canManage }));
vi.mock('@/hooks/queries/use-vpn-queries', () => ({
  useWaitingComputer: () => ({ isPending: false, ...state.waiting }),
  useVpnOffices: () => ({ data: [{ id: 'net_1', name: 'Utrecht' }] }),
  useVpnMutations: () => ({ approve: { mutate: state.approve, isPending: false, isError: false } }),
}));

import VpnConnectPage from './page';

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  state.canManage = false;
  state.waiting = { data: { name: 'Sanne-Laptop' } };
  state.approve.mockReset();
});

describe('confirming a computer', () => {
  it('asks for the code, and says so when it is not complete', async () => {
    const user = userEvent.setup();
    render(<VpnConnectPage />);
    const field = screen.getByLabelText('Code');
    await user.type(field, 'ladr{Enter}');
    expect(field).toBeInvalid();
    expect(field).toHaveFocus();
    await user.type(field, 'yg7p{Enter}');
    expect(screen.getByText('LADR-YG7P')).toBeInTheDocument();
    expect(screen.getByText(/Sanne-Laptop/)).toBeInTheDocument();
  });

  it('lets a computer in as the person’s own, only after they confirm', async () => {
    const user = userEvent.setup();
    state.approve.mockImplementation((_input, { onSuccess }: { onSuccess: () => void }) => onSuccess());
    render(<VpnConnectPage initialCode="ladr-yg7p" />);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(state.approve).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(state.approve.mock.calls[0]![0]).toEqual({ code: 'LADR-YG7P', officeId: undefined });
    expect(screen.queryByText('LADR-YG7P')).not.toBeInTheDocument();
  });

  it('makes a computer a gateway only of an office that was chosen', async () => {
    const user = userEvent.setup();
    state.canManage = true;
    render(<VpnConnectPage initialCode="LADR-YG7P" />);
    await user.click(screen.getByRole('radio', { name: /Gateway/ }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(state.approve).not.toHaveBeenCalled();
    await user.click(screen.getByRole('combobox', { name: 'Office' }));
    await user.click(await screen.findByRole('option', { name: 'Utrecht' }));
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(state.approve.mock.calls[0]![0]).toEqual({ code: 'LADR-YG7P', officeId: 'net_1' });
  });

  it('offers another code when this one expired', async () => {
    const user = userEvent.setup();
    state.waiting = { error: new ApiError('Not found', 404) };
    render(<VpnConnectPage initialCode="LADR-YG7P" />);
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Use another code' }));
    expect(screen.getByLabelText('Code')).toHaveValue('');
  });
});
