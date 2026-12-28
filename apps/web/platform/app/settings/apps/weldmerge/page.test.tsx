import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  perms: new Set<string>(),
  access: { isInstalled: true, isLoading: false },
  canRead: true,
  securityOn: false,
  search: '',
}));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: locale }) };
});
vi.mock('@weldsuite/permissions/react', () => ({ useCan: (key: string) => m.perms.has(key), useCanAny: () => m.canRead }));
vi.mock('@/hooks/use-app-access', () => ({ useAppAccess: () => m.access }));
vi.mock('@/hooks/queries/use-feature-flags-queries', () => ({ useFeatureFlag: () => m.securityOn }));
vi.mock('@/lib/router', () => ({ useSearchParams: () => new URLSearchParams(m.search) }));
vi.mock('@/app/weldmerge/layout', () => ({ WELDMERGE_READ_PERMISSIONS: [] }));
vi.mock('@/components/outside-eu/outside-eu-notice', () => ({ OutsideEuNotice: () => null }));
vi.mock('@/app/weldmerge/settings/accounts-section', () => ({ AccountsSection: () => <p>accounts section</p> }));
vi.mock('@/app/weldmerge/settings/labels-section', () => ({ LabelsSection: () => <p>labels section</p> }));
vi.mock('@/app/weldmerge/settings/notifications-section', () => ({ NotificationsSection: () => <p>notifications section</p> }));
vi.mock('@/app/weldmerge/settings/providers-section', () => ({ ProvidersSection: () => <p>providers section</p> }));
vi.mock('@/app/weldmerge/settings/security-section', () => ({ SecuritySection: () => <p>security section</p> }));
vi.mock('@/app/weldmerge/settings/teams-section', () => ({ TeamsSection: () => <p>teams section</p> }));
// The real tabs measure their width to decide what fits, which jsdom cannot.
vi.mock('@weldsuite/ui/components/page-tabs', () => ({
  PageTabs: ({ tabs }: { tabs: { id: string; label: string; icon?: unknown }[] }) => (
    <ul>
      {tabs.map((tab) => (
        <li key={tab.id}>{`${tab.label}${tab.icon ? '' : ' (no icon)'}`}</li>
      ))}
    </ul>
  ),
}));

import WeldMergeSettingsPage from './page';

const tm = en.weldmerge;
const tabs = () => screen.getAllByRole('listitem').map((item) => item.textContent);

beforeEach(() => {
  m.perms = new Set();
  m.access = { isInstalled: true, isLoading: false };
  m.canRead = true;
  m.securityOn = false;
  m.search = '';
});

describe('WeldMergeSettingsPage', () => {
  it('has every tab, each with an icon, for who manages WeldMerge', () => {
    m.perms = new Set([
      'merge_connections:read', 'merge_connections:manage', 'merge_teams:read', 'merge_teams:manage', 'merge_security:read',
    ]);
    m.securityOn = true;
    render(<WeldMergeSettingsPage />);
    expect(tabs()).toEqual([
      tm.settings.sections.providers,
      tm.settings.sections.teams,
      tm.settings.sections.labels,
      tm.settings.sections.accounts,
      tm.security.settings.title,
      tm.across.notifications.tab,
    ]);
    expect(screen.getByText('providers section')).toBeInTheDocument();
    expect(screen.queryByText(tm.settings.noAccess)).toBeNull();
  });

  it('leaves a member their own accounts, and says that the rest is read-only', () => {
    m.search = 'tab=teams';
    render(<WeldMergeSettingsPage />);
    expect(tabs()).toEqual([tm.settings.sections.accounts]);
    expect(screen.getByText('accounts section')).toBeInTheDocument();
    expect(screen.getByText(tm.settings.noAccess)).toBeInTheDocument();
  });

  it('opens the tab from the link', () => {
    m.perms = new Set(['merge_connections:read', 'merge_teams:read']);
    m.search = 'tab=labels';
    render(<WeldMergeSettingsPage />);
    expect(screen.getByText('labels section')).toBeInTheDocument();
  });

  it('says so when the app is not installed or not for this member', () => {
    m.access = { isInstalled: false, isLoading: false };
    const { unmount } = render(<WeldMergeSettingsPage />);
    expect(screen.getByText(en.common.empty.appNotInstalled)).toBeInTheDocument();
    unmount();

    m.access = { isInstalled: true, isLoading: false };
    m.canRead = false;
    render(<WeldMergeSettingsPage />);
    expect(screen.getByText(tm.noAccess)).toBeInTheDocument();
  });
});
