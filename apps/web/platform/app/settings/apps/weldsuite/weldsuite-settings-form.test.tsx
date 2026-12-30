import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const widgets = en.weldsuiteHome.widgets;
const page = en.weldsuiteHome.settingsPage;

const m = vi.hoisted(() => ({
  prefs: { data: undefined as unknown, isLoading: false },
  installed: [] as { appCode: string }[] | undefined,
  mutateAsync: vi.fn(),
  isPending: false,
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/components/shared/unsaved-changes-guard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: strings } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: strings, language: 'en', format: interpolate }) };
});
vi.mock('sonner', () => ({ toast: { success: m.toastSuccess, error: m.toastError } }));
vi.mock('@/lib/edition', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/edition')>()),
  isAppOffered: () => true,
  isFeatureAvailable: () => true,
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useUserPreferences: () => m.prefs,
  useUpdateUserPreferences: () => ({ mutateAsync: m.mutateAsync, isPending: m.isPending }),
}));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: m.installed }) }));
vi.mock('@/components/app-icon', () => ({ AppIcon: ({ icon }: { icon: string }) => <span data-icon={icon} /> }));
vi.mock('../skeletons', () => ({ AppSettingsSkeleton: () => <p>loading settings</p> }));
// The preview of the WeldSocial widget picked below.
vi.mock('@/hooks/queries/use-social-queries', () => ({
  useSocialAccounts: () => ({ data: { data: [] }, isLoading: false }),
  useSocialPosts: () => ({ data: { data: [] }, isLoading: false }),
}));

import WeldsuiteSettingsForm from './weldsuite-settings-form';

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.scrollIntoView = () => {};
});

beforeEach(() => {
  m.prefs = { data: { uiPreferences: {} }, isLoading: false };
  m.installed = [{ appCode: 'social' }];
  m.mutateAsync.mockReset().mockResolvedValue(undefined);
  m.isPending = false;
  m.toastSuccess.mockReset();
  m.toastError.mockReset();
});

/** Opens the widget picker of the first slot and lists the widgets it offers. */
async function openPicker() {
  await userEvent.click(screen.getAllByRole('combobox')[0]);
  const list = await screen.findByRole('listbox');
  return { list, names: within(list).queryAllByRole('option').map((o) => o.textContent ?? '') };
}

describe('WeldsuiteSettingsForm', () => {
  it('shows a skeleton while the preferences load', () => {
    m.prefs = { data: undefined, isLoading: true };
    render(<WeldsuiteSettingsForm />);
    expect(screen.getByText('loading settings')).toBeInTheDocument();
  });

  it('offers the widgets of WeldSocial when the App Store installed it as `social`', async () => {
    render(<WeldsuiteSettingsForm />);
    const { names } = await openPicker();
    expect(names).toContain(widgets['weldsocial-upcoming'].title);
    expect(names).not.toContain(widgets['weldstash-low-stock'].title);
    const option = screen.getByRole('option', { name: new RegExp(widgets['weldsocial-upcoming'].title) });
    expect(option.querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('social');
  });

  it('offers a widget across apps when the workspace has one of them', async () => {
    m.installed = [{ appCode: 'weldsign' }];
    const { unmount } = render(<WeldsuiteSettingsForm />);
    expect((await openPicker()).names).toContain(widgets['weldsuite-dates'].title);
    unmount();
    m.installed = [{ appCode: 'social' }];
    render(<WeldsuiteSettingsForm />);
    expect((await openPicker()).names).not.toContain(widgets['weldsuite-dates'].title);
  });

  it('offers every widget while the installed apps are unknown', async () => {
    m.installed = undefined;
    render(<WeldsuiteSettingsForm />);
    const { names } = await openPicker();
    expect(names).toContain(widgets['weldstash-low-stock'].title);
  });

  it('finds a widget by the words of its name, app or description', async () => {
    m.installed = undefined;
    render(<WeldsuiteSettingsForm />);
    const { list } = await openPicker();
    await userEvent.type(screen.getByPlaceholderText(page.pickWidgetPlaceholder), 'low stock');
    await waitFor(() => expect(within(list).getAllByRole('option')[0]).toHaveTextContent(widgets['weldstash-low-stock'].title));
    await userEvent.clear(screen.getByPlaceholderText(page.pickWidgetPlaceholder));
    await userEvent.type(screen.getByPlaceholderText(page.pickWidgetPlaceholder), 'zzzz nothing');
    expect(await screen.findByText(page.noWidgetFound)).toBeInTheDocument();
  });

  it('saves a picked widget from the save bar, which shows only once there is a change', async () => {
    render(<WeldsuiteSettingsForm />);
    expect(screen.queryByRole('button', { name: page.save })).toBeNull();

    await openPicker();
    await userEvent.click(screen.getByRole('option', { name: new RegExp(widgets['weldsocial-upcoming'].title) }));
    expect(screen.getByText(widgets['weldsocial-upcoming'].description)).toBeInTheDocument();
    expect(screen.getByText(page.preview)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: page.save }));
    expect(m.mutateAsync).toHaveBeenCalledWith({
      uiPreferences: {
        homeWidgets: { slots: [{ widgetId: 'weldsocial-upcoming', settings: { maxCount: 10 } }, null] },
        homeReady: true,
      },
    });
    await waitFor(() => expect(m.toastSuccess).toHaveBeenCalledWith(page.saved));
    expect(screen.queryByRole('button', { name: page.save })).toBeNull();
  });

  it('says so when the save fails', async () => {
    m.mutateAsync.mockRejectedValue(new Error('Server said no'));
    render(<WeldsuiteSettingsForm />);
    await openPicker();
    await userEvent.click(screen.getByRole('option', { name: new RegExp(widgets['weldsocial-upcoming'].title) }));
    await userEvent.click(screen.getByRole('button', { name: page.save }));
    await waitFor(() => expect(m.toastError).toHaveBeenCalledWith('Server said no'));
  });

  it('reads the saved widgets, dropping unknown ones, and Cancel and Delete put them back or clear them', async () => {
    m.prefs = {
      isLoading: false,
      data: {
        uiPreferences: {
          homeWidgets: {
            slots: [
              { widgetId: 'weldsocial-approvals', settings: { maxCount: 7 } },
              { widgetId: 'no-such-widget', settings: {} },
            ],
          },
        },
      },
    };
    render(<WeldsuiteSettingsForm />);
    expect(screen.getByText(widgets['weldsocial-approvals'].description)).toBeInTheDocument();
    expect(screen.getAllByText(page.pickAWidget).length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: page.delete }));
    expect(screen.queryByText(widgets['weldsocial-approvals'].description)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: page.cancel }));
    expect(screen.getByText(widgets['weldsocial-approvals'].description)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: page.save })).toBeNull();
  });

  it('turns "Ready for you" on Home off', async () => {
    render(<WeldsuiteSettingsForm />);
    const ready = screen.getByRole('switch', { name: page.ready });
    expect(ready).toBeChecked();
    await userEvent.click(ready);
    await userEvent.click(screen.getByRole('button', { name: page.save }));
    expect(m.mutateAsync).toHaveBeenCalledWith({ uiPreferences: { homeWidgets: { slots: [null, null] }, homeReady: false } });
  });
});
