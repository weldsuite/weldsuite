import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const env = vi.hoisted(() => ({ settings: {} as { data: Record<string, unknown> }, save: vi.fn() }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@tanstack/react-router', () => ({ useBlocker: () => ({ proceed: vi.fn(), reset: vi.fn(), status: 'idle' }) }));
vi.mock('@/lib/auth', () => ({ useOrganization: () => ({ organization: { name: 'Acme' } }) }));
vi.mock('@/hooks/use-current-member', () => ({ useCurrentMember: () => ({ data: { role: 'ADMIN' } }) }));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceSettings: () => ({ data: env.settings, isLoading: false }),
  useUpdateWorkspaceSettings: () => ({ mutateAsync: env.save, isPending: false }),
}));
vi.mock('@/components/settings/country-select', () => ({ CountrySelect: () => null }));
vi.mock('./workspace-name-section', () => ({ WorkspaceNameSection: () => null }));
vi.mock('./workspace-slug-card', () => ({ WorkspaceSlugCard: () => null }));
vi.mock('./delete-workspace-section', () => ({ DeleteWorkspaceSection: () => null }));
vi.mock('./logo-upload', () => ({
  LogoUpload: (props: { onLogoUploaded: (url: string) => void }) => (
    <button type="button" onClick={() => props.onLogoUploaded('https://cdn.test/new.png')}>
      upload logo
    </button>
  ),
}));

import { en } from '@weldsuite/i18n/locales/en';
import { BusinessSettingsForm } from './business-settings-form';

const saved = { legalName: 'Acme B.V.', tradingName: 'Acme', country: 'NL', timezone: 'Europe/Amsterdam', logoUrl: null };

beforeEach(() => {
  env.settings = { data: saved };
  env.save.mockReset().mockResolvedValue({});
});

describe('BusinessSettingsForm', () => {
  it('keeps what is typed when a new logo reloads the settings (TASK-870)', async () => {
    const view = render(<BusinessSettingsForm />);
    const tradingName = await screen.findByDisplayValue('Acme');
    fireEvent.change(tradingName, { target: { value: 'Acme Bikes' } });

    fireEvent.click(screen.getByRole('button', { name: 'upload logo' }));
    await waitFor(() => expect(env.save).toHaveBeenCalledWith({ logoUrl: 'https://cdn.test/new.png' }));
    env.settings = { data: { ...saved, legalName: 'Acme Holding B.V.', logoUrl: 'https://cdn.test/new.png' } };
    view.rerender(<BusinessSettingsForm />);

    // The reloaded value lands in the field nobody touched; the typed one stays, still unsaved.
    expect(await screen.findByDisplayValue('Acme Holding B.V.')).toBeInTheDocument();
    expect(screen.getByLabelText(en.settings.generalSettings.tradingName)).toHaveValue('Acme Bikes');
  });
});
