import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { registerObjectPanel, useObjectPanel, type ObjectPanelComponentProps } from '@/components/object-panel';
import type { CompanyPanelProps } from '@/components/objects/company/company-panel';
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
const copyText = vi.hoisted(() => vi.fn((_text: string, done: () => void) => done()));
vi.mock('@/lib/clipboard', () => ({ copyText }));
vi.mock('@/lib/crm/company-logo', () => ({
  useCompanyLogo: () => undefined,
  logoDomainForCompany: () => undefined,
  useRowsWithCompanyLogos: (rows: unknown[]) => rows,
}));

/** The page's own address, and what the router asks before it leaves it. */
const nav = vi.hoisted(() => ({ block: vi.fn(() => () => undefined) }));
vi.mock('@tanstack/react-router', async (original) => {
  const router = { history: { block: nav.block } };
  return { ...(await original<object>()), useRouter: () => router, useRouterState: () => '/browser-panel' };
});
const openInNewTab = vi.hoisted(() => vi.fn());
vi.mock('@/lib/open-in-new-tab', async (original) => ({ ...(await original<object>()), openInNewTab }));

/** WeldCRM's company panel has its own tests: here it says what the page gave it. */
vi.mock('@/components/objects/company/company-panel', () => ({
  CompanyPanel: ({ id, onClose, onBack, onModeChange, extraTabs = [] }: CompanyPanelProps) => {
    const { open } = useObjectPanel();
    return (
      <section aria-label={`Company ${id}`}>
        {onBack && <button onClick={onBack}>Back</button>}
        <button onClick={onClose}>Close</button>
        <button onClick={() => onModeChange?.('fullscreen')}>Expand</button>
        <button onClick={() => open({ type: 'test_person', id: 'per_1', stack: true })}>Jo Smit</button>
        {extraTabs.map((extra) => (
          <div key={extra.id} role="tabpanel" aria-label={extra.label}>
            {extra.content}
          </div>
        ))}
      </section>
    );
  },
}));
registerObjectPanel({
  type: 'test_person',
  component: ({ id, onClose, onBack, onModeChange }: ObjectPanelComponentProps) => (
    <section aria-label={`Person ${id}`}>
      {onBack && <button onClick={onBack}>Back</button>}
      <button onClick={onClose}>Close</button>
      <button onClick={() => onModeChange?.('fullscreen')}>Expand</button>
    </section>
  ),
});
vi.mock('./record-panel-providers', () => ({ RecordPanelProviders: ({ children }: { children: ReactNode }) => children }));

const createTask = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries/use-task-queries', () => ({ useCreateTask: () => ({ mutate: createTask, isPending: false }) }));
const createNote = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries/use-notes-queries', () => ({ useCreateNote: () => ({ mutate: createNote, isPending: false }) }));
const drive = vi.hoisted(() => ({ upload: vi.fn(), create: vi.fn(), update: vi.fn() }));
vi.mock('@/hooks/queries/use-drive-queries', () => ({
  useCreateDriveFile: () => ({ mutateAsync: drive.create }),
  useUpdateDriveFile: () => ({ mutateAsync: drive.update }),
}));
vi.mock('@/hooks/use-file-upload', () => ({ useFileUpload: () => ({ uploadFile: drive.upload }) }));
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
const desk = vi.hoisted(() => ({ asked: [] as unknown[], rows: [] as unknown[] }));
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<object>()),
  useQueries: ({ queries }: { queries: { queryKey: unknown[] }[] }) => {
    desk.asked = queries.map((query) => query.queryKey.at(-1));
    return queries.map(() => ({ data: { data: desk.rows }, isLoading: false, isError: false, refetch: vi.fn() }));
  },
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({}), useAppApiClient: () => ({}) }));

const pass = vi.hoisted(() => ({ items: [] as unknown[], reveal: vi.fn(), totp: vi.fn() }));
vi.mock('@/hooks/queries/use-weldpass-passwords-queries', () => ({
  useWeldPassItems: () => ({ data: pass.items, isLoading: false, error: null }),
  useRevealWeldPassItem: () => ({ mutateAsync: pass.reveal, reset: vi.fn() }),
  useWeldPassTotp: () => ({ mutate: pass.totp, reset: vi.fn(), isPending: false }),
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
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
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

  it('saves the page as a note on the company whose site it is', async () => {
    companies.list = [{ id: 'com_1', displayName: 'Acme' }];
    show('save');
    await userEvent.click(await screen.findByRole('radio', { name: 'Note' }));
    await userEvent.type(screen.getByLabelText('Comment'), 'Ask <b>Jo</b>');
    await userEvent.click(screen.getByRole('button', { name: 'Save note' }));
    const [note, { onSuccess }] = createNote.mock.calls[0]!;
    expect(note).toMatchObject({ subject: 'About Acme', recordKind: 'company', recordId: 'com_1', recordName: 'Acme' });
    expect(note.description).toContain('<p>Ask &lt;b&gt;Jo&lt;/b&gt;</p>');
    act(() => onSuccess());
    expect(toast.success).toHaveBeenCalled();
    expect(screen.getByLabelText<HTMLTextAreaElement>('Comment').value).toBe('');
  });

  describe('as a PDF', () => {
    const open = async () => {
      show('save');
      await userEvent.click(await screen.findByRole('radio', { name: 'File' }));
      await userEvent.click(screen.getByRole('button', { name: 'Save to WeldDrive' }));
    };

    beforeEach(() => {
      panel.capture.mockResolvedValue({ name: 'About Acme.pdf', type: 'application/pdf', data: new Uint8Array([1, 2, 3]) });
      drive.upload.mockResolvedValue({ fileKey: 'drive/1.pdf', url: 'https://files.test/1.pdf' });
      drive.create.mockResolvedValue({ data: { id: 'fil_1' } });
      drive.update.mockResolvedValue({});
    });

    it('keeps the page in WeldDrive, with where it came from', async () => {
      await open();
      await waitFor(() => expect(toast.success).toHaveBeenCalled());
      expect(panel.capture).toHaveBeenCalledWith(7);
      expect(drive.create.mock.calls[0]![0]).toMatchObject({ fileName: 'About Acme.pdf', fileSize: 3, fileKey: 'drive/1.pdf' });
      expect(drive.update.mock.calls[0]![0]).toMatchObject({ id: 'fil_1', description: expect.stringContaining('From the email') });
    });

    it('says so when the page gives no PDF', async () => {
      panel.capture.mockResolvedValue(null);
      await open();
      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(drive.upload).not.toHaveBeenCalled();
    });

    it('says why when the storage is full', async () => {
      drive.upload.mockImplementation(async (_file, { onStorageFull }) => {
        onStorageFull('Storage is full');
        return null;
      });
      await open();
      await waitFor(() => expect(toast.error).toHaveBeenCalledWith('Storage is full'));
      expect(drive.create).not.toHaveBeenCalled();
    });
  });

  describe('the customer behind the website', () => {
    const acme = { id: 'com_1', displayName: 'Acme', website: 'acme-anvils.com', email: 'Info@acme-anvils.com' };
    const panelOf = (name: string) => screen.findByRole('region', { name });

    beforeEach(() => {
      desk.rows = [];
    });

    it("is WeldCRM's own company panel, which closes this one and opens full size in a tab", async () => {
      companies.list = [acme];
      show('customer');
      const company = within(await panelOf('Company com_1'));
      expect(companies.asked).toHaveBeenCalledWith({ limit: 25, domain: 'acme-anvils.com' });
      expect(company.queryByRole('button', { name: 'Back' })).toBeNull();
      await userEvent.click(company.getByRole('button', { name: 'Expand' }));
      expect(openInNewTab).toHaveBeenCalledWith('/weldcrm/companies?stack=company:com_1:fullscreen');
      await userEvent.click(company.getByRole('button', { name: 'Close' }));
      expect(browser.showPanel).toHaveBeenCalledWith(null);
    });

    it('shows a person of the company in its place, with a way back', async () => {
      companies.list = [acme];
      show('customer');
      await userEvent.click(within(await panelOf('Company com_1')).getByRole('button', { name: 'Jo Smit' }));
      const person = within(await panelOf('Person per_1'));
      expect(screen.queryByRole('region', { name: 'Company com_1' })).toBeNull();
      await userEvent.click(person.getByRole('button', { name: 'Expand' }));
      expect(openInNewTab).toHaveBeenCalledWith('/weldcrm/companies?stack=test_person:per_1:fullscreen');
      await userEvent.click(person.getByRole('button', { name: 'Back' }));
      expect(await panelOf('Company com_1')).toBeTruthy();
      expect(browser.showPanel).not.toHaveBeenCalled();
    });

    it('is asked for when several companies have the website', async () => {
      companies.list = [acme, { ...acme, id: 'com_2', displayName: 'Acme Anvils BV' }];
      show('customer');
      expect(await screen.findByRole('heading', { name: 'Companies with this website' })).toBeTruthy();
      await userEvent.click(screen.getByRole('button', { name: 'Acme Anvils BV' }));
      await userEvent.click(within(await panelOf('Company com_2')).getByRole('button', { name: 'Back' }));
      expect(await screen.findByRole('button', { name: 'Acme' })).toBeTruthy();
    });

    it('has its WeldDesk conversations, over the addresses of the company and its people', async () => {
      companies.list = [acme];
      desk.rows = [
        { id: 'con_1', title: 'Old question', createdAt: '2026-01-02T10:00:00Z', lastMessageAt: null },
        { id: 'con_2', title: null, name: null, conversationNumber: 12, createdAt: '2026-01-01T10:00:00Z', lastMessageAt: '2026-03-01T10:00:00Z' },
      ];
      show('customer');
      const tab = within(await screen.findByRole('tabpanel', { name: 'Conversations' }));
      expect(desk.asked).toEqual(['info@acme-anvils.com', 'jo@acme-anvils.com']);
      // Found under both addresses, listed once, the newest first.
      const rows = tab.getAllByRole('button', { name: /^(#12|Old question)$/ });
      expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual(['#12', 'Old question']);
      await userEvent.click(rows[0]!);
      expect(openInNewTab).toHaveBeenCalledWith('/welddesk/inbox/con_2');
    });
  });

  it('opens a link to another page of WeldSuite in a tab, and stays the panel', () => {
    show('groups');
    const { blockerFn } = (nav.block.mock.calls as unknown as [{ blockerFn: (args: object) => boolean }][])[0]![0];
    const leaves = (pathname: string) =>
      !blockerFn({ currentLocation: { pathname: '/w/acme/browser-panel' }, nextLocation: { pathname, href: `${pathname}?a=1` } });
    expect(leaves('/w/acme/weldcall/call_1')).toBe(false);
    expect(openInNewTab).toHaveBeenCalledWith('/w/acme/weldcall/call_1?a=1');
    openInNewTab.mockClear();
    // The same page, and signing out.
    expect(leaves('/browser-panel')).toBe(true);
    expect(leaves('/auth/login')).toBe(true);
    expect(openInNewTab).not.toHaveBeenCalled();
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

    it('copies the sign-in code', async () => {
      pass.items = [{ ...login('a', 'acme-anvils.com'), hasTotp: true }];
      pass.totp.mockImplementationOnce((_ref, { onSuccess }) => onSuccess({ code: '123456' }));
      show('passwords');
      await userEvent.click(await screen.findByRole('button', { name: 'Copy code' }));
      expect(pass.totp.mock.calls[0]![0]).toEqual({ vaultId: 'v1', itemId: 'a' });
      expect(copyText.mock.calls[0]![0]).toBe('123456');
      expect(toast.success).toHaveBeenCalledWith('Code copied');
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

  it('names a group after the customer it belongs to', async () => {
    companies.list = [{ id: 'com_1', displayName: 'Acme BV' }];
    show('groups');
    await userEvent.click(await screen.findByRole('button', { name: 'New group' }));
    await userEvent.click(screen.getByRole('radio', { name: 'Company' }));
    await userEvent.click(screen.getByRole('button', { name: 'Company' }));
    await userEvent.click(await screen.findByText('Acme BV'));
    await userEvent.click(screen.getByRole('button', { name: 'Create group' }));
    expect(panel.group).toHaveBeenCalledWith({
      type: 'create', name: 'Acme BV', record: { type: 'company', id: 'com_1', name: 'Acme BV' }, tabIds: [7],
    });
  });

  describe('a group', () => {
    const group = {
      id: 'g1', name: 'Acme', color: 'green', open: true, tabs: [{ url: site.url, title: 'About Acme' }],
      record: { type: 'company' as const, id: 'com_1', name: 'Acme BV' },
    };
    const menu = async (more = {}) => {
      show('groups', { groups: [{ ...group, ...more }] });
      await userEvent.click(await screen.findByRole('button', { name: /Acme/ }));
    };

    it('closes and opens again', async () => {
      show('groups', { groups: [group, { ...group, id: 'g2', open: false }] });
      const [first, second] = await screen.findAllByRole('listitem');
      await userEvent.click(within(first!).getAllByRole('button')[0]!);
      await userEvent.click(within(second!).getAllByRole('button')[0]!);
      expect(panel.group.mock.calls).toEqual([[{ type: 'close', id: 'g1' }], [{ type: 'open', id: 'g2' }]]);
    });

    it('takes the tab on screen, and links to its customer', async () => {
      await menu();
      expect(screen.getByRole('menuitem', { name: /Acme BV/ }).getAttribute('href')).toBe(
        'https://app.test/w/acme/weldcrm/companies?stack=company:com_1:panel',
      );
      await userEvent.click(screen.getAllByRole('menuitem')[0]!);
      expect(panel.group).toHaveBeenCalledWith({ type: 'assign', id: 'g1', tabId: 7 });
    });

    it('is shared as a link that holds its addresses', async () => {
      await menu();
      await userEvent.click(screen.getAllByRole('menuitem')[1]!);
      expect(copyText.mock.calls[0]![0]).toMatch(/^https:\/\/app\.test\/w\/acme\/shared-tabs#.+/);
      expect(toast.success).toHaveBeenCalled();
    });

    it('says so when the shell refuses', async () => {
      panel.group.mockResolvedValueOnce(false);
      await menu();
      await userEvent.click(screen.getAllByRole('menuitem').at(-1)!);
      expect(panel.group).toHaveBeenCalledWith({ type: 'remove', id: 'g1' });
      await waitFor(() => expect(toast.error).toHaveBeenCalled());
    });
  });
});
