/** A list that could not be loaded says so and offers "Try again"; it does not look empty (TASK-1054). */
import type { ComponentType, ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@weldsuite/i18n/provider';

/** Every call of the API client fails, however deep: `client.people.list()`, `client.get()`. */
const server = vi.hoisted(() => {
  const calls = vi.fn();
  const failing = (): unknown =>
    new Proxy(() => undefined, {
      get: (_target, key) => (key === 'then' ? undefined : failing()),
      apply: () => {
        calls();
        return Promise.reject(new Error('Server error'));
      },
    });
  return { calls, client: failing() };
});
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: () => Promise.resolve(server.client) }),
}));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
  useParams: () => ({}),
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock('@tanstack/react-router', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-router')>()),
  useNavigate: () => vi.fn(),
}));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useUser: () => ({ user: null, isLoaded: true }),
  useAuth: () => ({ isLoaded: true, isSignedIn: true, orgId: 'org', userId: 'user', getToken: async () => 'token' }),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useCurrentUserAvatar: () => null }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/contexts/call-context', () => ({ useCall: () => ({ setIsDialerOpen: vi.fn(), setInitialDialerNumber: vi.fn() }) }));
vi.mock('@/app/weldcall/components/weldcall-gate', () => ({ WeldCallGate: ({ children }: { children: ReactNode }) => children }));

const pages: Record<string, () => Promise<ComponentType>> = {
  'call people': async () => (await import('./weldcall/people/page')).default,
  'company lists': async () => (await import('./weldcrm/companies/lists/page')).default,
  notes: async () => (await import('./weldcrm/notes/page')).default,
  'voice agents': async () => (await import('./welddesk/ai-agents/page')).default,
  'chat widgets': async () => (await import('./welddesk/chat-widget/page')).default,
  articles: async () => (await import('./welddesk/knowledge/page')).default,
  'email addresses': async () => (await import('./welddesk/settings/integrations/email/email-settings-client')).EmailSettingsClient,
  'saved replies': async () => (await import('./welddesk/settings/saved-replies/saved-replies-settings')).SavedRepliesSettings,
  'ticket types': async () => (await import('./welddesk/settings/ticket-types/ticket-types-settings')).TicketTypesSettings,
  'WeldData leads': async () => {
    const { WelddataLeadsGrid } = await import('./welddata/components/welddata-leads-grid');
    return () => <WelddataLeadsGrid listId="L" listName="Prospects" listKind="person" />;
  },
};

beforeEach(() => server.calls.mockClear());

it.each(Object.keys(pages))('%s: says that loading failed and tries again', async (name) => {
  const Page = await pages[name]!();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
  render(
    <I18nProvider initialLanguage="en">
      <QueryClientProvider client={client}>
        <Page />
      </QueryClientProvider>
    </I18nProvider>,
  );

  const retry = await screen.findByRole('button', { name: 'Try again' }, { timeout: 5000 });
  const before = server.calls.mock.calls.length;
  await userEvent.click(retry);
  await waitFor(() => expect(server.calls.mock.calls.length).toBeGreaterThan(before));
}, 30_000);
