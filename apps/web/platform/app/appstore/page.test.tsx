import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AvailableApp } from '@/hooks/queries/use-settings-queries';

const store = vi.hoisted(() => ({ apps: [] as unknown[] | undefined }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/hooks/queries/use-settings-queries', async (importOriginal) => ({
  isListedInStore: (await importOriginal<typeof import('@/hooks/queries/use-settings-queries')>()).isListedInStore,
  useAvailableApps: () => ({ data: store.apps, isLoading: false }),
  useAppCategories: () => ({ data: [], isLoading: false }),
  useCanManageApps: () => ({ data: true, isLoading: false }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => false, isOwner: true }) }));
vi.mock('@/components/breadcrumb-header', () => ({ BreadcrumbHeader: () => null }));
vi.mock('@/components/layout/module-content', () => ({
  ModuleContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('./app-store-client', () => ({
  AppStoreClient: ({ initialApps }: { initialApps: AvailableApp[] }) => (
    <ul>
      {initialApps.map((app) => (
        <li key={app.code}>{app.code}</li>
      ))}
    </ul>
  ),
}));

import AppStorePage from './page';

afterEach(cleanup);

describe('AppStorePage', () => {
  it('leaves out the business apps of a private workspace', () => {
    store.apps = [
      { code: 'weldmail', isListed: true },
      { code: 'weldagent', isListed: true, includedInPlan: false },
      { code: 'weldhr', isListed: false, includedInPlan: false },
    ];
    render(<AppStorePage />);
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['weldmail', 'weldagent']);
  });

  it('shows every app when the server does not say', () => {
    store.apps = [{ code: 'weldmail' }, { code: 'weldhr', includedInPlan: false }];
    render(<AppStorePage />);
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('stands empty when the catalog could not be read', () => {
    store.apps = undefined;
    render(<AppStorePage />);
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });
});
