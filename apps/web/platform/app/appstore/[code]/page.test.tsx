import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { AvailableApp } from '@/hooks/queries/use-settings-queries';

const store = vi.hoisted(() => ({ code: 'weldmail', apps: [] as unknown[] | undefined }));
vi.mock('@/lib/router', () => ({ useParams: () => ({ code: store.code }) }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/hooks/queries/use-settings-queries', async (importOriginal) => ({
  isListedInStore: (await importOriginal<typeof import('@/hooks/queries/use-settings-queries')>()).isListedInStore,
  useAvailableApps: () => ({ data: store.apps, isLoading: false }),
  useCanManageApps: () => ({ data: true, isLoading: false }),
}));
vi.mock('../app-categories', () => ({ getConsolidatedCategory: (category: string) => category }));
vi.mock('../appstore-no-access', () => ({ AppStoreNoAccess: () => null }));
vi.mock('../skeletons', () => ({ AppStoreDetailSkeleton: () => null }));
vi.mock('./app-detail-client', () => ({
  AppDetailClient: ({ app, otherApps }: { app: AvailableApp; otherApps: AvailableApp[] }) => (
    <>
      <h1>{app.code}</h1>
      <ul>
        {otherApps.map((other) => (
          <li key={other.code}>{other.code}</li>
        ))}
      </ul>
    </>
  ),
}));

import AppDetailPage from './page';

afterEach(() => {
  cleanup();
  store.code = 'weldmail';
});

const apps = [
  { code: 'weldmail', category: 'Productivity', isListed: true },
  { code: 'weldcalendar', category: 'Productivity', isListed: true },
  { code: 'weldhost', category: 'Hosting', isListed: true },
  { code: 'weldhr', category: 'Productivity', isListed: false },
];

describe('AppDetailPage', () => {
  it('suggests no business apps in a private workspace', () => {
    store.apps = apps;
    render(<AppDetailPage />);
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['weldcalendar']);
  });

  it('still opens a business app from a direct link', () => {
    store.apps = apps;
    store.code = 'weldhr';
    render(<AppDetailPage />);
    expect(screen.getByRole('heading', { name: 'weldhr' })).toBeInTheDocument();
  });

  it('says so when the app is not in the catalog', () => {
    store.apps = undefined;
    render(<AppDetailPage />);
    expect(screen.queryByRole('heading')).not.toBeInTheDocument();
  });
});
