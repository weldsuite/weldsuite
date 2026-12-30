import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({ preferences: vi.fn(), refetch: vi.fn(), ready: vi.fn(), navigate: vi.fn(), can: vi.fn(), apps: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  useRouter: () => ({ preloadRoute: () => Promise.resolve() }),
}));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { firstName: 'Eva' } }) }));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({ useUserPreferences: mocks.preferences }));
vi.mock('@/hooks/queries/use-weldagent-queries', () => ({
  useAgentReady: mocks.ready,
  useMarkWorkSeen: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-draft-answer-queries', () => ({ useWaitingDraftAnswers: () => ({ data: undefined }) }));
vi.mock('@/components/breadcrumb-header', () => ({ BreadcrumbHeader: () => null }));
vi.mock('@/components/layout/module-content', () => ({
  ModuleContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/weldagent/agent-chat-input', () => ({
  AgentChatInput: () => null,
  AgentSuggestions: () => <p>starters</p>,
}));
vi.mock('@/lib/home-widgets/registry', () => ({
  HOME_WIDGETS: {},
  emptySlots: () => [null, null],
  isWidgetEnabled: () => false,
  widgetAppIcon: (module: string) => module,
}));

vi.mock('@weldsuite/permissions/react', () => ({ usePermissionsMaybe: () => ({ can: mocks.can }) }));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: mocks.apps }));

import HomePage from './home-page';

function renderHome(preferences: { data?: object; isError?: boolean }) {
  mocks.preferences.mockReturnValue({ isError: false, refetch: mocks.refetch, ...preferences });
  render(
    <I18nProvider initialLanguage="en">
      <HomePage />
    </I18nProvider>,
  );
}

describe('Home', () => {
  beforeEach(() => {
    mocks.refetch.mockReset();
    mocks.ready.mockReset().mockReturnValue({ data: undefined, isLoading: false });
    mocks.navigate.mockReset();
    mocks.can.mockReset().mockReturnValue(true);
    mocks.apps.mockReset().mockReturnValue({ data: ['weldbooks', 'welddesk'].map((appCode) => ({ appCode })) });
  });

  it('says there are no widgets only once the settings are there', () => {
    mocks.apps.mockReturnValue({ data: [] });
    renderHome({ data: {} });
    expect(screen.getByRole('heading', { name: en.weldsuiteHome.empty.title })).toBeInTheDocument();
  });

  it('does not say so while the settings load', () => {
    renderHome({});
    expect(screen.getByRole('heading', { name: /Eva/ })).toBeInTheDocument();
    expect(screen.queryByText(en.weldsuiteHome.empty.title)).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('offers to try again when the settings do not load', async () => {
    renderHome({ isError: true });
    expect(screen.queryByText(en.weldsuiteHome.empty.title)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button'));
    expect(mocks.refetch).toHaveBeenCalledOnce();
  });

  it('asks what is ready, unless the person turned that off', () => {
    renderHome({ data: {} });
    expect(mocks.ready).toHaveBeenLastCalledWith(true);
    renderHome({ data: { uiPreferences: { homeReady: false } } });
    expect(mocks.ready).toHaveBeenLastCalledWith(false);
  });

  const { items: asks, title: asksTitle } = en.weldsuiteHome.ask;

  it('suggests questions while nothing is ready, about the apps the workspace has', async () => {
    renderHome({ data: {} });
    const questions = within(screen.getByRole('region', { name: asksTitle })).getAllByRole('button');
    expect(questions).toHaveLength(4);
    expect(screen.queryByText(en.weldsuiteHome.empty.title)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.weldsuiteHome.empty.cta })).toBeInTheDocument();
    expect(screen.queryByText('starters')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: new RegExp(asks.owed.title.replace('?', '\\?')) }));
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: '/new-chat', search: { prompt: asks.owed.prompt, conversation: undefined } }),
    );
  });

  it('suggests nothing the person may not read', () => {
    mocks.can.mockImplementation((key: string) => key === 'welddesk:tickets:read');
    renderHome({ data: {} });
    expect(screen.getByText(asks.tickets.title)).toBeInTheDocument();
    expect(screen.queryByText(asks.costs.title)).not.toBeInTheDocument();
  });

  it('keeps the plain starters when there is nothing to suggest', () => {
    mocks.apps.mockReturnValue({ data: [] });
    renderHome({ data: {} });
    expect(screen.queryByText(asksTitle)).not.toBeInTheDocument();
    expect(screen.getByText('starters')).toBeInTheDocument();
  });

  it('suggests nothing while it looks, when something is ready, or when turned off', () => {
    mocks.ready.mockReturnValue({ data: undefined, isLoading: true });
    renderHome({ data: {} });
    expect(screen.queryByText(asksTitle)).not.toBeInTheDocument();
    mocks.ready.mockReturnValue({
      data: { work: [], approvals: [{ agentId: 'agt_1', agentName: 'Chaser', count: 1 }] },
      isLoading: false,
    });
    renderHome({ data: {} });
    expect(screen.queryByText(asksTitle)).not.toBeInTheDocument();
    mocks.ready.mockReturnValue({ data: undefined, isLoading: false });
    renderHome({ data: { uiPreferences: { homeReady: false } } });
    expect(screen.queryByText(asksTitle)).not.toBeInTheDocument();
  });
});
