import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '@weldsuite/api-client';

const mocks = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), revoke: vi.fn() }));

const key = {
  id: 'wak_1',
  name: 'Reports',
  keyPrefix: 'wsk_12345678',
  scopes: ['contacts:read'],
  createdAt: '2026-01-05T10:00:00.000Z',
};

vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useWorkspaceApiKeys: () => ({ data: { data: [key] }, isLoading: false }),
  useCreateWorkspaceApiKey: () => ({ mutateAsync: mocks.create, isPending: false }),
  useRevokeWorkspaceApiKey: () => ({ mutateAsync: mocks.revoke, isPending: false }),
  useUpdateWorkspaceApiKey: () => ({ mutateAsync: mocks.update, isPending: false }),
}));
vi.mock('@/components/entity-list', () => ({ FilterPills: () => null }));
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (id: string) => id }));
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});

import { ApiKeysSection } from './api-keys-section';

const T = 'sweep.settings.apiKeys';
const WORDS = "API keys aren't included in your plan.";
const refusal = new ApiError('Request failed', 403, {
  error: { code: 'PLAN_LIMIT_REACHED', message: WORDS },
});

async function create() {
  const user = userEvent.setup();
  render(<ApiKeysSection />);
  await user.click(screen.getByRole('button', { name: `${T}.generateKey` }));
  await user.type(screen.getByLabelText(`${T}.nameLabel`), 'New');
  await user.click(screen.getAllByRole('checkbox')[0]!);
  await user.click(screen.getByRole('button', { name: `${T}.createButton` }));
}

async function edit() {
  const user = userEvent.setup();
  render(<ApiKeysSection />);
  await user.click(screen.getByRole('button', { name: `${T}.openMenu` }));
  await user.click(await screen.findByRole('menuitem', { name: `${T}.edit` }));
  await user.click(screen.getByRole('button', { name: `${T}.saveChanges` }));
}

describe('ApiKeysSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it("says in the API's words that the plan has no API keys", async () => {
    mocks.create.mockRejectedValue(refusal);
    await create();
    expect(await screen.findByText(WORDS)).toBeInTheDocument();
  });

  it('keeps the message of any other failure', async () => {
    mocks.create.mockRejectedValue(new Error('offline'));
    await create();
    expect(await screen.findByText('offline')).toBeInTheDocument();
  });

  it('says the same when a key would gain permissions', async () => {
    mocks.update.mockRejectedValue(refusal);
    await edit();
    expect(await screen.findByText(WORDS)).toBeInTheDocument();
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'wak_1' }));
  });

  it('falls back to its own words for an unknown failure', async () => {
    mocks.update.mockRejectedValue('odd');
    await edit();
    expect(await screen.findByText(`${T}.errors.updateFailed`)).toBeInTheDocument();
  });

  it('deletes a key only once confirmed', async () => {
    const user = userEvent.setup();
    render(<ApiKeysSection />);
    const askToDelete = async () => {
      await user.click(screen.getByRole('button', { name: `${T}.openMenu` }));
      await user.click(await screen.findByRole('menuitem', { name: `${T}.delete` }));
      await screen.findByRole('dialog', { name: `${T}.delete` });
    };
    await askToDelete();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.revoke).not.toHaveBeenCalled();

    await askToDelete();
    await user.click(screen.getByRole('button', { name: 'common.actions.delete' }));
    await waitFor(() => expect(mocks.revoke).toHaveBeenCalledWith('wak_1'));
  });
});
