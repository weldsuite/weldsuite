import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { en } from '@weldsuite/i18n/locales/en';
import { renderWithProviders } from '@/app/weldbooks/invoices/components/test-utils';

const state = vi.hoisted(() => ({
  secrets: {} as Record<string, unknown>,
  reveal: vi.fn(),
  refetch: vi.fn(),
}));

const SECRET = {
  id: 'sec_1',
  key: 'API_KEY',
  note: null,
  version: 1,
  valueLength: 8,
  valueHint: null,
  updatedAt: '2026-12-01T10:00:00.000Z',
};

vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
}));
vi.mock('@/lib/router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/router')>()),
  useParams: () => ({ projectId: 'prj_1' }),
}));
vi.mock('@weldsuite/permissions/react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@weldsuite/permissions/react')>()),
  usePermissions: () => ({ can: () => true, isLoading: false }),
}));
vi.mock('./components/project-page', () => ({
  ProjectPage: ({ toolbar, children }: { toolbar: { actionButtons: ReactNode }; children: ReactNode }) => (
    <div>
      {toolbar.actionButtons}
      {children}
    </div>
  ),
}));
vi.mock('@/hooks/queries/use-weldpass-queries', () => ({
  useWeldPassProject: () => ({
    data: {
      id: 'prj_1',
      slug: 'shop',
      environments: [{ id: 'env_1', slug: 'prod', name: 'Production', secretCount: 3, isProduction: true }],
    },
    isLoading: false,
    error: null,
  }),
  useWeldPassSecrets: () => state.secrets,
  useDeleteWeldPassSecret: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useExportWeldPassEnvironment: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
// The dialogs, reduced to the callback that says the write went through.
vi.mock('../components/secret-dialogs', () => ({
  useRevealer: () => ({ mutateAsync: state.reveal }),
  SecretDialog: ({ onSaved }: { onSaved: (outcomes: unknown[]) => void }) => (
    <button type="button" onClick={() => onSaved([])}>
      saved
    </button>
  ),
  HistoryDialog: ({ onRestored }: { onRestored: () => void }) => (
    <button type="button" onClick={onRestored}>
      restored
    </button>
  ),
  ImportDialog: () => null,
}));

import WeldPassProjectPage from './page';

const ts = en.weldpass.secrets;
const button = (name: string) => screen.getByRole('button', { name });

describe('WeldPass project secrets', () => {
  beforeEach(() => {
    state.refetch = vi.fn();
    state.reveal = vi.fn().mockResolvedValue({ ...SECRET, value: 'old-value' });
    state.secrets = { data: [SECRET], isLoading: false, error: null, isLoadingError: false, refetch: state.refetch };
  });

  async function revealOld() {
    fireEvent.click(button(ts.reveal));
    expect(await screen.findByText('old-value')).toBeInTheDocument();
  }

  it('hides a shown value once a new one is saved', async () => {
    renderWithProviders(<WeldPassProjectPage />);
    await revealOld();
    fireEvent.click(button(en.common.actions.view));
    fireEvent.click(button('saved'));

    expect(screen.queryByText('old-value')).toBeNull();
    // Copy only goes with a shown value, so the old one can't be copied either.
    expect(screen.queryByRole('button', { name: ts.copy })).toBeNull();
    expect(button(ts.reveal)).toBeInTheDocument();
  });

  it('hides a shown value once an earlier version is restored', async () => {
    renderWithProviders(<WeldPassProjectPage />);
    await revealOld();
    fireEvent.click(button(ts.history));
    fireEvent.click(button('restored'));
    expect(screen.queryByText('old-value')).toBeNull();
  });

  it('hides a shown value when the list brings a newer version', async () => {
    renderWithProviders(<WeldPassProjectPage />);
    await revealOld();
    state.secrets = { ...state.secrets, data: [{ ...SECRET, version: 2 }] };
    fireEvent.click(button(ts.history));
    await waitFor(() => expect(screen.queryByText('old-value')).toBeNull());
  });

  it('says loading failed, with a retry, instead of that the environment is empty', () => {
    state.secrets = { data: undefined, isLoading: false, error: new Error('boom'), isLoadingError: true, refetch: state.refetch };
    renderWithProviders(<WeldPassProjectPage />);

    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(ts.emptyTitle)).toBeNull();
    expect(screen.queryByText(ts.importEnv)).toBeNull();
    fireEvent.click(button(en.common.actions.retry));
    expect(state.refetch).toHaveBeenCalled();
  });

  it('still offers the import for an environment that is empty', () => {
    state.secrets = { data: [], isLoading: false, error: null, isLoadingError: false, refetch: state.refetch };
    renderWithProviders(<WeldPassProjectPage />);
    expect(screen.getByText(ts.emptyTitle)).toBeInTheDocument();
    expect(screen.getAllByText(ts.importEnv).length).toBeGreaterThan(0);
  });
});
