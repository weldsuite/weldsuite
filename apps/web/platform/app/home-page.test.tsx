import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';

const mocks = vi.hoisted(() => ({ preferences: vi.fn(), refetch: vi.fn(), ready: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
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
  AgentSuggestions: () => null,
}));
vi.mock('@/lib/home-widgets/registry', () => ({
  HOME_WIDGETS: {},
  emptySlots: () => [null, null],
  isWidgetEnabled: () => false,
  widgetAppIcon: (module: string) => module,
}));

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
    mocks.ready.mockReset().mockReturnValue({ data: undefined });
  });

  it('says there are no widgets only once the settings are there', () => {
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
});
