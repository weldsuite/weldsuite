import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserPageText, BrowserPanelState } from '@/types/weldsuite-desktop';

const panel = {
  getState: vi.fn<() => Promise<BrowserPanelState | null>>(),
  onState: vi.fn(),
  read: vi.fn<(tabId: number) => Promise<BrowserPageText | null>>(),
  capture: vi.fn(),
  probeLogin: vi.fn(),
  fillLogin: vi.fn(),
  group: vi.fn(async () => true),
};
const browser = { showPanel: vi.fn(async () => true), panel };
const shell = vi.hoisted(() => ({ api: null as unknown }));
vi.mock('@/lib/desktop', () => ({ getDesktop: () => shell.api }));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const APPS = ['weldflow', 'weldcrm', 'welddrive', 'weldpass', 'welddesk', 'weldmail'].map((appCode) => ({ appCode, name: appCode }));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: APPS }) }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'usr_1' } }), useAuth: () => ({}) }));
vi.mock('@/lib/workspace-url-rewrite', () => ({ publicLink: (path: string) => `https://app.test/w/acme${path}` }));
vi.mock('@/lib/crm/company-logo', () => ({ useCompanyLogo: () => undefined }));

const createTask = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries/use-task-queries', () => ({ useCreateTask: () => ({ mutate: createTask, isPending: false }) }));
vi.mock('@/hooks/queries/use-notes-queries', () => ({ useCreateNote: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({ useCreateDriveFile: vi.fn(), useUpdateDriveFile: vi.fn() }));
vi.mock('@/hooks/use-file-upload', () => ({ useFileUpload: vi.fn() }));
vi.mock('@/components/weldflow/project-select', () => ({ ProjectSelect: () => null }));
vi.mock('@/hooks/queries/use-projects-queries', () => ({ useProjects: () => ({ data: { data: [] } }) }));

const companies = vi.hoisted(() => ({ list: [] as unknown[], asked: vi.fn(), create: vi.fn() }));
vi.mock('@/components/objects/company/use-company-data', () => ({
  useCompanies: (filters: unknown) => {
    companies.asked(filters);
    return { data: { data: companies.list }, isLoading: false, error: null, refetch: vi.fn() };
  },
  useCompanyPeople: () => ({
    data: { data: [{ person: { id: 'per_1', displayName: 'Jo Smit', email: 'jo@acme-anvils.com' } }] },
    isLoading: false,
    isError: false,
  }),
  useCreateCompany: () => ({ mutate: companies.create, isPending: false }),
}));
vi.mock('@/hooks/queries/use-customer-deals-queries', () => ({
  useCustomerDeals: () => ({ data: { data: [{ id: 'opp_1', name: 'Anvils', amount: '1200', currency: 'EUR' }] }, isLoading: false }),
}));
vi.mock('@tanstack/react-query', async (original) => ({ ...(await original<object>()), useQueries: () => [] }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({}), useAppApiClient: () => ({}) }));

const pass = vi.hoisted(() => ({ items: [] as unknown[], reveal: vi.fn() }));
vi.mock('@/hooks/queries/use-weldpass-passwords-queries', () => ({
  useWeldPassItems: () => ({ data: pass.items, isLoading: false, error: null }),
  useRevealWeldPassItem: () => ({ mutateAsync: pass.reveal, reset: vi.fn() }),
  useWeldPassTotp: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false }),
}));

const chat = vi.hoisted(() => ({ send: vi.fn(), context: undefined as unknown }));
vi.mock('@/hooks/queries/use-ai-chat', () => ({
  createChatStore: () => ({}),
  useWeldAgentChat: ({ context }: { context: unknown }) => {
    chat.context = context;
    return { messages: [], sendMessage: chat.send, retry: vi.fn(), reset: vi.fn(), isSending: false, error: null };
  },
}));
vi.mock('@/components/weldagent/agent-chat-input', () => ({ AgentChatInput: () => null }));
vi.mock('@/components/weldagent/chat/chat-message', () => ({ AssistantMessage: () => null, TypingIndicator: () => null, UserMessage: () => null }));

import BrowserPanelPage from './page';

const site: NonNullable<BrowserPanelState['page']> = {
  tabId: 7,
  url: 'https://www.acme-anvils.com/about',
  title: 'About Acme',
  source: { url: 'https://app.test/w/acme/weldmail/unified/inbox/m1', title: 'Your quote', app: 'weldmail', messageId: 'm1' },
  loading: false,
  failed: false,
  version: 1,
};
const tab = (id: number, url: string, more = {}) => ({ id, url, title: `Tab ${id}`, web: true, active: false, group: null, ...more });
const text = (url: string): BrowserPageText => ({
  url, title: 'About Acme', siteName: 'Acme', description: '', selection: '', text: `Text of ${url}`, truncated: false,
  emails: ['info@acme-anvils.com'], phones: [], organization: null,
});

function show(section: BrowserPanelState['section'], more: Partial<BrowserPanelState> = {}) {
  panel.getState.mockResolvedValue({ section, page: site, tabs: [tab(7, site.url, { active: true })], groups: [], ...more });
  mount();
}

const mount = () =>
  render(
    <I18nProvider initialLanguage="en">
      <BrowserPanelPage />
    </I18nProvider>,
  );

describe('the panel next to a website', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shell.api = { browser };
    panel.onState.mockReturnValue(() => undefined);
    panel.read.mockImplementation(async (id) => text(id === 7 ? site.url : 'https://other.example/'));
    companies.list = [];
    pass.items = [];
  });

  it('says where it belongs in a browser', () => {
    shell.api = null;
    mount();
    expect(screen.getByText(/belongs to the WeldSuite desktop app/)).toBeTruthy();
  });

  it('follows the shell, and closes through it', async () => {
    show('save');
    await screen.findByRole('heading', { name: 'Save to WeldSuite' });
    act(() => panel.onState.mock.calls[0]![0]({ section: 'groups', page: null, tabs: [], groups: [] }));
    expect(screen.getByRole('heading', { name: 'Tab groups' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(browser.showPanel).toHaveBeenCalledWith(null);
  });

  it('saves the page as a task linked to the email it came from', async () => {
    show('save');
    await userEvent.type(await screen.findByLabelText('Comment'), 'Compare with ours');
    await userEvent.click(screen.getByRole('button', { name: 'Create task' }));
    expect(createTask.mock.calls[0]![0]).toMatchObject({
      title: 'About Acme',
      assigneeId: 'usr_1',
      description:
        'Compare with ours\n\nWeb page: About Acme https://www.acme-anvils.com/about\n\n' +
        'From the email “Your quote”: https://app.test/w/acme/weldmail/unified/inbox/m1',
    });
  });

  it('shows the customer behind the website', async () => {
    companies.list = [{ id: 'com_1', displayName: 'Acme', website: 'acme-anvils.com' }];
    show('customer');
    expect((await screen.findByRole('link', { name: 'Open in WeldCRM' })).getAttribute('href')).toBe(
      'https://app.test/w/acme/weldcrm/companies?stack=company:com_1:panel',
    );
    expect(companies.asked).toHaveBeenCalledWith({ limit: 5, domain: 'acme-anvils.com' });
    expect(screen.getByText('Jo Smit')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Anvils/ })).toBeTruthy();
  });

  it('adds a new customer with what the page says, once the person agrees', async () => {
    show('customer');
    await userEvent.click(await screen.findByRole('button', { name: 'Add to WeldCRM' }));
    expect(((await screen.findByLabelText('Name')) as HTMLInputElement).value).toBe('Acme');
    expect(companies.create).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Add to WeldCRM' }));
    expect(companies.create.mock.calls[0]![0]).toMatchObject({
      name: 'Acme', website: 'acme-anvils.com', email: 'info@acme-anvils.com', lifecycleStage: 'lead',
    });
  });

  it('asks WeldAgent about the page on screen and one to compare it with', async () => {
    show('agent', { tabs: [tab(7, site.url, { active: true }), tab(8, 'https://other.example/')] });
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Summarise this page' }).disabled).toBe(false));
    await userEvent.click(screen.getByRole('button', { name: 'Summarise this page' }));
    expect(chat.send).toHaveBeenCalledWith('Summarise this page');
    expect(chat.context).toMatchObject({ pages: [{ url: site.url }] });

    await userEvent.click(screen.getByRole('button', { name: 'Add a page to compare' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Tab 8' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Compare these pages in a table' }));
    expect(chat.context).toMatchObject({ pages: [{ url: site.url }, { url: 'https://other.example/' }] });
  });

  describe('passwords', () => {
    const login = (id: string, host: string) => ({ id, vaultId: 'v1', type: 'login', title: `Login ${id}`, subtitle: 'jo', host, hasTotp: false });

    it('lists only what belongs to the address, and fetches the password after finding a form', async () => {
      pass.items = [login('a', 'acme-anvils.com'), login('b', 'acme-example.test')];
      pass.reveal.mockResolvedValue({ fields: { username: 'jo', password: 'secret' } });
      panel.probeLogin.mockResolvedValueOnce({ status: 'no-fields' });
      show('passwords');
      const row = (await screen.findByText('Login a')).closest('li')!;
      expect(screen.queryByText('Login b')).toBeNull();

      await userEvent.click(within(row).getByRole('button', { name: 'Fill in' }));
      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(pass.reveal).not.toHaveBeenCalled();

      panel.probeLogin.mockResolvedValueOnce({ status: 'probed', hasUsername: true, hasPassword: true });
      panel.fillLogin.mockResolvedValueOnce({ status: 'filled', username: true, password: true, passwordFields: 1 });
      await userEvent.click(within(row).getByRole('button', { name: 'Fill in' }));
      await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Login filled in'));
      expect(panel.fillLogin).toHaveBeenCalledWith(7, 'https://www.acme-anvils.com', { username: 'jo', password: 'secret' });
    });

    it('fills in nothing on a page that is not encrypted', async () => {
      pass.items = [login('a', 'acme-anvils.com')];
      show('passwords', { page: { ...site, url: 'http://acme-anvils.com/login' } });
      expect(await screen.findByText(/isn't encrypted/)).toBeTruthy();
      expect(screen.queryByText('Login a')).toBeNull();
    });
  });

  it('makes a group of the tabs that are ticked', async () => {
    show('groups', { tabs: [tab(7, site.url, { active: true }), tab(8, 'https://other.example/')] });
    await userEvent.click(await screen.findByRole('button', { name: 'New group' }));
    await userEvent.type(screen.getByLabelText('Name'), 'Acme');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Tab 8' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    expect(panel.group).toHaveBeenCalledWith({ type: 'create', name: 'Acme', record: null, tabIds: [7, 8] });
  });
});
