import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  settings: { data: undefined as unknown, isLoading: false, isError: false, refetch: vi.fn() },
  mutate: vi.fn(),
  canManage: true,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('sonner', () => ({ toast: { success: m.toastSuccess, error: m.toastError } }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@weldsuite/permissions/react', () => ({
  usePermissions: () => ({ can: (key: string) => key === 'settings:manage' && m.canManage }),
}));
vi.mock('@/hooks/queries/use-meeting-settings-queries', () => ({
  useMeetingSettings: () => m.settings,
  useUpdateMeetingSettings: () => ({ mutate: m.mutate, isPending: false }),
}));

import { BlockedNameWords } from './blocked-name-words';

const tb = en.settings.weldmeet.blockedNames;
const input = () => screen.getByRole('textbox', { name: tb.label });
const removeName = (word: string) => tb.remove.replace('{word}', word);

describe('BlockedNameWords', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.canManage = true;
    m.settings = { data: { blockedNameWords: ['admin'] }, isLoading: false, isError: false, refetch: vi.fn() };
  });

  it('adds the words typed, several at once, and empties the field when saved', async () => {
    m.mutate.mockImplementationOnce((_input, options: { onSuccess: () => void }) => options.onSuccess());
    render(<BlockedNameWords />);
    await userEvent.type(input(), ' support, WeldSuite team {Enter}');
    expect(m.mutate).toHaveBeenCalledWith({ blockedNameWords: ['admin', 'support', 'WeldSuite team'] }, expect.anything());
    expect(input()).toHaveValue('');
    expect(m.toastSuccess).toHaveBeenCalledWith(tb.saved);
  });

  it('keeps what was typed when saving fails', async () => {
    m.mutate.mockImplementationOnce((_input, options: { onError: () => void }) => options.onError());
    render(<BlockedNameWords />);
    await userEvent.type(input(), 'support{Enter}');
    expect(input()).toHaveValue('support');
    expect(m.toastError).toHaveBeenCalledWith(tb.saveFailed);
  });

  it('says at the field why a word cannot be added', async () => {
    render(<BlockedNameWords />);
    await userEvent.type(input(), 'Admin{Enter}');
    expect(screen.getByText(tb.duplicate)).toBeInTheDocument();
    expect(input()).toBeInvalid();
    expect(input()).toHaveFocus();
    await userEvent.clear(input());
    expect(screen.queryByText(tb.duplicate)).toBeNull();
    await userEvent.type(input(), '?!{Enter}');
    expect(screen.getByText(tb.invalid)).toBeInTheDocument();
    await userEvent.clear(input());
    await userEvent.type(input(), `${'a'.repeat(101)}{Enter}`);
    expect(screen.getByText(tb.tooLong.replace('{count}', '100'))).toBeInTheDocument();
    expect(m.mutate).not.toHaveBeenCalled();
  });

  it('removes a word', async () => {
    render(<BlockedNameWords />);
    await userEvent.click(screen.getByRole('button', { name: removeName('admin') }));
    expect(m.mutate).toHaveBeenCalledWith({ blockedNameWords: [] }, expect.anything());
  });

  it('only shows the list without settings:manage', () => {
    m.canManage = false;
    render(<BlockedNameWords />);
    expect(screen.getByText('admin')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says so when the list is empty or cannot be read', () => {
    m.settings.data = { blockedNameWords: [] };
    const { unmount } = render(<BlockedNameWords />);
    expect(screen.getByText(tb.empty)).toBeInTheDocument();
    unmount();
    m.settings = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
    render(<BlockedNameWords />);
    expect(screen.getByText(tb.loadFailed)).toBeInTheDocument();
  });
});
