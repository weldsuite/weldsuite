import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import MailSecuritySettingsPage from './page';

const env = vi.hoisted(() => ({
  role: 'ADMIN',
  query: { data: { phishingProtection: 'standard' } as unknown, isError: false, refetch: vi.fn() },
  mutate: vi.fn(),
}));
vi.mock('@/hooks/use-current-member', () => ({ useCurrentMember: () => ({ data: { role: env.role } }) }));
vi.mock('@/hooks/queries/use-mail-security-queries', () => ({
  useMailSecuritySettings: () => env.query,
  useUpdateMailSecuritySettings: () => ({ mutate: env.mutate, isPending: false }),
}));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: english } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: english }) };
});

const copy = en.settings.weldmail.security;

beforeEach(() => {
  env.role = 'ADMIN';
  env.query = { data: { phishingProtection: 'standard' }, isError: false, refetch: vi.fn() };
  env.mutate.mockReset();
});

describe('MailSecuritySettingsPage', () => {
  it('saves the level an admin picks', () => {
    render(<MailSecuritySettingsPage />);
    const save = screen.getByRole('button', { name: copy.save });
    expect(screen.getByRole('radio', { name: copy.levels.standard.label })).toBeChecked();
    expect(save).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: copy.levels.strict.label }));
    fireEvent.click(save);
    expect(env.mutate).toHaveBeenCalledWith({ phishingProtection: 'strict' }, expect.anything());
  });

  it('only shows the level to a member', () => {
    env.role = 'MEMBER';
    render(<MailSecuritySettingsPage />);
    expect(screen.getByRole('radio', { name: copy.levels.strict.label })).toBeDisabled();
    expect(screen.queryByRole('button', { name: copy.save })).toBeNull();
    expect(screen.getByText(copy.adminOnly)).toBeInTheDocument();
  });

  it('offers to try again when the settings do not load', () => {
    env.query = { data: undefined, isError: true, refetch: vi.fn() };
    render(<MailSecuritySettingsPage />);
    expect(screen.getByText(copy.loadFailed)).toBeInTheDocument();
  });
});
