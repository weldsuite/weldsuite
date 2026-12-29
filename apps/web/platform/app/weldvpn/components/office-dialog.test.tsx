import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ManagedVpnOffice } from '@weldsuite/app-api-client/schemas/vpn';

const { create, update } = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useWorkspaceMemberDirectory: () => ({ data: { data: [] } }) }));
vi.mock('@/hooks/queries/use-vpn-queries', () => ({
  useVpnMutations: () => ({ createOffice: { mutate: create, isPending: false }, updateOffice: { mutate: update, isPending: false } }),
}));

import { OfficeDialog } from './office-dialog';

describe('the office form', () => {
  beforeEach(() => {
    create.mockReset();
    update.mockReset();
  });

  it('asks for a private range before it adds the office', async () => {
    const user = userEvent.setup();
    render(<OfficeDialog onClose={vi.fn()} />);
    await user.type(screen.getByLabelText('Name'), 'Utrecht');
    const range = screen.getByLabelText('Address range');
    await user.type(range, '8.8.8.0/24{Enter}');
    await waitFor(() => expect(range).toBeInvalid());
    expect(range).toHaveFocus();
    expect(create).not.toHaveBeenCalled();

    await user.clear(range);
    await user.type(range, '192.168.1.0/24{Enter}');
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0]![0]).toEqual({ name: 'Utrecht', addresses: '192.168.1.0/24', people: [] });
  });

  it('changes the name and the people, never the range', async () => {
    const user = userEvent.setup();
    const office = { id: 'net_1', name: 'Utrecht', addresses: '192.168.1.0/24', people: ['usr_1'] } as ManagedVpnOffice;
    render(<OfficeDialog office={office} onClose={vi.fn()} />);
    expect(screen.queryByLabelText('Address range')).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Name'), ' West{Enter}');
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]![0]).toEqual({ id: 'net_1', input: { name: 'Utrecht West', people: ['usr_1'] } });
  });
});
