import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { getTranslations } from '@/lib/i18n';
import WeldMailSettingsPage from './page';

const env = vi.hoisted(() => ({ isPersonal: false, hasMembers: true, ownDomains: true, templates: true, tab: '' }));
vi.mock('@/hooks/use-personal-workspace', () => ({
  usePersonalWorkspace: () => ({ isPersonal: env.isPersonal, hasMembers: env.hasMembers, hasAi: true }),
}));
vi.mock('@/hooks/queries/use-mail-queries', () => ({ useOwnMailDomainsAllowed: () => env.ownDomains }));
vi.mock('@/hooks/queries/use-mail-sending-queries', () => ({
  useMailSendingUsage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: () => env.templates }) }));
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: () => true }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(env.tab ? { tab: env.tab } : {}),
}));
vi.mock('./accounts/page', () => ({ default: () => <div>accounts page</div> }));
vi.mock('./domains/page', () => ({ default: () => <div>domains page</div> }));
vi.mock('./signatures/page', () => ({ default: () => <div>signatures page</div> }));
vi.mock('./templates/page', () => ({ default: () => <div>templates page</div> }));
vi.mock('./groups/page', () => ({ default: () => <div>groups page</div> }));
vi.mock('./limits/page', () => ({ default: () => <div>limits page</div> }));
vi.mock('./labels/page', () => ({ default: () => <div>labels page</div> }));
vi.mock('./rules/page', () => ({ default: () => <div>rules page</div> }));
vi.mock('./security/page', () => ({ default: () => <div>security page</div> }));

const tabs = getTranslations('settings').weldmail.tabs;

beforeEach(() => {
  Object.assign(env, { isPersonal: false, hasMembers: true, ownDomains: true, templates: true, tab: '' });
});

describe('WeldMailSettingsPage', () => {
  it('has domains and groups for a company, whatever its plan', () => {
    Object.assign(env, { ownDomains: false, tab: 'domains' });
    render(<WeldMailSettingsPage />);
    expect(screen.getByRole('tab', { name: tabs.groups })).toBeInTheDocument();
    expect(screen.getByText('domains page')).toBeInTheDocument();
  });

  it.each(['domains', 'groups'])('opens the accounts when one person on a private plan follows a link to %s', (tab) => {
    Object.assign(env, { isPersonal: true, hasMembers: false, ownDomains: false, tab });
    render(<WeldMailSettingsPage />);
    expect(screen.queryByText(tabs.domains)).toBeNull();
    expect(screen.queryByText(tabs.groups)).toBeNull();
    expect(screen.getByText('accounts page')).toBeInTheDocument();
  });

  it('has them on a private plan with own domains and members', () => {
    Object.assign(env, { isPersonal: true, tab: 'groups' });
    render(<WeldMailSettingsPage />);
    expect(screen.getByRole('tab', { name: tabs.domains })).toBeInTheDocument();
    expect(screen.getByText('groups page')).toBeInTheDocument();
  });

  it('has the templates only for people who may read them', () => {
    Object.assign(env, { tab: 'templates' });
    const { unmount } = render(<WeldMailSettingsPage />);
    expect(screen.getByText('templates page')).toBeInTheDocument();
    unmount();

    Object.assign(env, { templates: false });
    render(<WeldMailSettingsPage />);
    expect(screen.queryByText(tabs.templates)).toBeNull();
    expect(screen.getByText('accounts page')).toBeInTheDocument();
  });
});
