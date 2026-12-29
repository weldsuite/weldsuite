import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const tb = en.weldslides.brandKit;

const m = vi.hoisted(() => ({
  kit: { data: null as unknown, isLoading: false, error: null as unknown, refetch: vi.fn() },
  canManage: true,
  save: { mutate: vi.fn(), isPending: false },
  remove: { mutate: vi.fn(), isPending: false },
  upload: { uploadFile: vi.fn(), isUploading: false },
  auth: { getToken: async () => 'token' },
}));

vi.mock('@/components/shared/unsaved-changes-guard', () => ({ UnsavedChangesGuard: () => null }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en: strings } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: strings, language: 'en' }) };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => m.canManage }));
vi.mock('@/hooks/queries/use-presentation-queries', () => ({
  useBrandKit: () => m.kit,
  useBrandKitMutations: () => ({ save: m.save, remove: m.remove }),
}));
vi.mock('@/hooks/use-file-upload', () => ({ useFileUpload: () => m.upload }));
vi.mock('@/lib/auth', () => ({ useAuth: () => m.auth }));
vi.mock('@/app/settings/skeletons', () => ({ SettingsFormPageSkeleton: () => <p>loading</p> }));

import BrandKitPage from './page';

const savedKit = {
  name: 'Acme',
  logos: [],
  colors: { accent1: '112233' },
  fonts: { heading: 'Georgia', body: 'Arial' },
  updatedAt: '2026-12-01T00:00:00Z',
};

beforeEach(() => {
  m.kit = { data: null, isLoading: false, error: null, refetch: vi.fn() };
  m.canManage = true;
  m.save.mutate.mockReset();
});

describe('BrandKitPage', () => {
  it('starts a new kit from the default colours and fonts, without a save bar', () => {
    render(<BrandKitPage />);
    expect(screen.getByLabelText(tb.heading)).toHaveValue('Calibri');
    expect(screen.getByLabelText(tb.body)).toHaveValue('Calibri');
    expect(screen.queryByRole('button', { name: tb.save })).toBeNull();
  });

  it('fills the form from the saved kit, over the defaults', () => {
    m.kit = { ...m.kit, data: savedKit };
    render(<BrandKitPage />);
    expect(screen.getByLabelText(tb.name)).toHaveValue('Acme');
    expect(screen.getByLabelText(tb.heading)).toHaveValue('Georgia');
    expect(screen.getByRole('button', { name: tb.remove })).toBeInTheDocument();
  });

  it('shows the save bar after a change, saves from it, and Cancel puts the kit back', async () => {
    m.kit = { ...m.kit, data: savedKit };
    render(<BrandKitPage />);
    await userEvent.clear(screen.getByLabelText(tb.name));
    await userEvent.type(screen.getByLabelText(tb.name), 'Acme Ltd');

    await userEvent.click(screen.getByRole('button', { name: tb.save }));
    expect(m.save.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Acme Ltd', fonts: { heading: 'Georgia', body: 'Arial' } }),
      expect.anything(),
    );

    await userEvent.click(screen.getByRole('button', { name: en.common.actions.cancel }));
    expect(screen.getByLabelText(tb.name)).toHaveValue('Acme');
    expect(screen.queryByRole('button', { name: tb.save })).toBeNull();
  });

  it('keeps Save off while the kit has no name', async () => {
    render(<BrandKitPage />);
    await userEvent.type(screen.getByLabelText(tb.heading), 'x');
    expect(screen.getByRole('button', { name: tb.save })).toBeDisabled();
  });

  it('shows the kit read-only, without a save bar, to someone who may not manage settings', async () => {
    m.canManage = false;
    m.kit = { ...m.kit, data: savedKit };
    render(<BrandKitPage />);
    expect(screen.getByText(tb.readOnly)).toBeInTheDocument();
    expect(screen.getByLabelText(tb.name)).toBeDisabled();
    expect(screen.queryByRole('button', { name: tb.remove })).toBeNull();
  });
});
