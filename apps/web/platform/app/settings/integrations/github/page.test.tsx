import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/lib/i18n', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { getTranslations: (namespace: keyof typeof en) => en[namespace] };
});
vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  const { interpolate } = await import('@weldsuite/i18n/provider');
  return { useI18n: () => ({ t: en, language: 'en', format: interpolate }) };
});
vi.mock('@weldsuite/i18n/client', () => ({ useTranslations: () => (key: string) => key }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/hooks/use-workspace-url', () => ({ useWorkspaceUrl: () => (path: string) => path }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ canAny: () => true }) }));
vi.mock('@/hooks/queries/use-outside-eu-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries/use-outside-eu-queries')>()),
  useOutsideEuServices: () => ({ data: undefined }),
  useOutsideEuServiceFor: () => null,
  useOutsideEuSwitchedOff: () => false,
}));
const connection = vi.hoisted(() => ({ asked: 0 }));
vi.mock('@/hooks/queries/use-github-queries', () => {
  const mutation = () => ({ mutateAsync: vi.fn(), isPending: false });
  return {
    useGithubConnection: () => {
      connection.asked += 1;
      return { data: { data: null }, isLoading: false };
    },
    useLinkedRepos: () => ({ data: { data: [] }, isLoading: false }),
    useDiscoverableInstallations: () => ({ data: { data: [] }, isLoading: false }),
    useGetInstallUrl: mutation,
    useDisconnectGithub: mutation,
    useUpdateRepoLink: mutation,
    useUnlinkRepo: mutation,
    useGithubSync: mutation,
    useRecoverInstallation: mutation,
  };
});
vi.mock('../workflow/use-workflow-connection', () => ({ useWorkflowConnection: () => ({}) }));
vi.mock('../workflow/workflow-connection-section', () => ({
  WorkflowConnectionAction: ({ connectLabel }: { connectLabel?: string }) => <button type="button">{connectLabel}</button>,
  WorkflowConnectionSection: () => <p>workflow actions</p>,
  WorkflowConnectionSectionView: () => <p>workflow actions</p>,
}));

import { en } from '@weldsuite/i18n/locales/en';
import { setRuntimeConfig } from '@/lib/runtime-config';
import GithubIntegrationPage from './page';

const copy = en.settings.integrations;

afterEach(() => {
  setRuntimeConfig(null);
  connection.asked = 0;
});

describe('Settings → Integrations → GitHub', () => {
  it('connects the GitHub App where repositories sync', () => {
    render(<GithubIntegrationPage />);
    expect(screen.getByText(copy.github.alreadyInstalled)).toBeInTheDocument();
    expect(connection.asked).toBeGreaterThan(0);
  });

  it('keeps only the workflow connection where the edition lacks integration-sync', () => {
    setRuntimeConfig({ backend: 'rust', edition: 'eu', modules: ['core', 'connect'], unavailableFeatures: ['integration-sync'] });
    render(<GithubIntegrationPage />);
    expect(screen.getByRole('button', { name: copy.workflowConnections.useInWorkflows })).toBeInTheDocument();
    expect(screen.getByText('workflow actions')).toBeInTheDocument();
    expect(screen.queryByText(copy.github.alreadyInstalled)).toBeNull();
    expect(connection.asked).toBe(0);
  });
});
