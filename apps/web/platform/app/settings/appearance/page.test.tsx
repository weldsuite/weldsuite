import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const ta = en.settings.appearance;

const m = vi.hoisted(() => ({
  language: 'en' as string,
  setLanguage: vi.fn(),
  put: vi.fn(),
  toastError: vi.fn(),
  prefs: { data: { theme: 'system', fontSize: 16 }, isLoading: false },
  mutation: { mutateAsync: vi.fn() },
  theme: { setTheme: vi.fn() },
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: strings } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: strings, language: m.language, setLanguage: m.setLanguage }) };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: m.toastError } }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => ({ put: m.put }) }) }));
vi.mock('@/hooks/use-theme', () => ({ useTheme: () => m.theme }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useUserPreferences: () => m.prefs,
  useUpdateTheme: () => m.mutation,
  useUpdateFontSize: () => m.mutation,
}));
vi.mock('@/app/settings/skeletons', () => ({ SettingsAppearanceSkeleton: () => <p>loading</p> }));

import AppearanceSettingsPage from './page';

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  m.language = 'en';
  m.setLanguage.mockReset();
  m.put.mockReset().mockResolvedValue(undefined);
  m.toastError.mockReset();
});

async function openLanguages() {
  await userEvent.click(screen.getByRole('combobox', { name: /English/ }));
  return screen.findByRole('listbox');
}

describe('the language menu', () => {
  it('lists each language in its own name with its English name, and saves the one picked', async () => {
    render(<AppearanceSettingsPage />);
    const list = await openLanguages();
    const dutch = within(list).getByRole('option', { name: /Nederlands/ });
    expect(dutch).toHaveTextContent('Dutch');
    await userEvent.click(dutch);
    expect(m.setLanguage).toHaveBeenCalledWith('nl');
    await waitFor(() => expect(m.put).toHaveBeenCalledWith('/user-preferences', { language: 'nl' }));
  });

  it('finds a language by its English name or code', async () => {
    render(<AppearanceSettingsPage />);
    const list = await openLanguages();
    await userEvent.type(screen.getByPlaceholderText(ta.language.searchPlaceholder), 'German');
    await waitFor(() => expect(within(list).getAllByRole('option')[0]).toHaveTextContent('Deutsch'));
    await userEvent.clear(screen.getByPlaceholderText(ta.language.searchPlaceholder));
    await userEvent.type(screen.getByPlaceholderText(ta.language.searchPlaceholder), '0000');
    expect(await screen.findByText(ta.language.noResults)).toBeInTheDocument();
  });

  it('does nothing when the current language is picked again', async () => {
    render(<AppearanceSettingsPage />);
    const list = await openLanguages();
    await userEvent.click(within(list).getByRole('option', { name: /^English/ }));
    expect(m.setLanguage).not.toHaveBeenCalled();
    expect(m.put).not.toHaveBeenCalled();
  });

  it('says so when the language cannot be saved', async () => {
    m.put.mockRejectedValue(new Error('offline'));
    render(<AppearanceSettingsPage />);
    const list = await openLanguages();
    await userEvent.click(within(list).getByRole('option', { name: /Nederlands/ }));
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith(ta.messages.languageError));
  });
});
