import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const MEMBERS = [
  { userId: 'user_1', name: 'Ada Lovelace', email: 'ada@example.com', status: 'ACTIVE' },
  { userId: 'user_2', name: null, email: 'grace@example.com', status: 'ACTIVE' },
  // An invitation nobody accepted yet: listed by the API, but it is nobody.
  { userId: 'invited_3', name: 'Pending Person', email: 'pending@example.com', status: 'PENDING' },
];

vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => ({ get: async () => ({ data: MEMBERS }) }) }),
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});

vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));

import { MemberSelect } from './member-select';

function renderSelect(props: Partial<React.ComponentProps<typeof MemberSelect>> = {}) {
  const onChange = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <label htmlFor="owner">Owner</label>
      <MemberSelect id="owner" value="" onChange={onChange} {...props} />
    </QueryClientProvider>,
  );
  return { onChange, trigger: () => screen.getByLabelText('Owner') };
}

describe('MemberSelect', () => {
  it('gives its button the id, so a form label names it', async () => {
    const { trigger } = renderSelect({ value: 'user_1' });
    expect(trigger()).toHaveRole('button');
    // The chosen member shows by name once the members have loaded.
    expect(await screen.findByText('Ada Lovelace')).toBeInTheDocument();
  });

  it('lists the members, not the pending invitations, and picks one', async () => {
    const { onChange, trigger } = renderSelect();

    fireEvent.click(trigger());
    fireEvent.click(await screen.findByRole('option', { name: 'Ada Lovelace' }));

    expect(onChange).toHaveBeenCalledWith('user_1');
    // A member without a name is listed by address.
    fireEvent.click(trigger());
    expect(await screen.findByRole('option', { name: 'grace@example.com' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Pending Person' })).not.toBeInTheDocument();
  });

  it('offers "Clear", which empties the field', async () => {
    const { onChange, trigger } = renderSelect({ value: 'user_1' });

    fireEvent.click(trigger());
    await screen.findByRole('option', { name: 'Ada Lovelace' });
    fireEvent.click(screen.getByRole('option', { name: 'Clear' }));

    expect(onChange).toHaveBeenCalledWith('');
  });

  it('leaves "Clear" out of a field that cannot be empty', async () => {
    const { trigger } = renderSelect({ value: 'user_1', allowClear: false });

    fireEvent.click(trigger());
    await screen.findByRole('option', { name: 'Ada Lovelace' });

    expect(screen.queryByRole('option', { name: 'Clear' })).not.toBeInTheDocument();
  });
});
