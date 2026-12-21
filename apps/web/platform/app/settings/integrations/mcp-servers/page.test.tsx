import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { en } from '@weldsuite/i18n/locales/en';

const m = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('sonner', () => ({ toast: m.toast }));
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({
    getClient: async () => ({ get: m.get, post: m.post, patch: m.patch, delete: m.del }),
  }),
}));
vi.mock('@/components/settings', () => ({
  IntegrationDetailLayout: ({ children, onConnect, connectLabel }: { children: ReactNode; onConnect: () => void; connectLabel: string }) => (
    <div>
      <button type="button" onClick={onConnect}>
        layout-{connectLabel}
      </button>
      {children}
    </div>
  ),
}));
// Radix Select needs pointer APIs jsdom lacks: a native select stands in.
vi.mock('@weldsuite/ui/components/select', () => ({
  Select: ({ value, onValueChange, children }: { value: string; onValueChange: (v: string) => void; children: ReactNode }) => (
    <select aria-label="auth-type" value={value} onChange={(e) => onValueChange(e.target.value)}>
      {children}
    </select>
  ),
  SelectTrigger: () => null,
  SelectValue: () => null,
  SelectContent: ({ children }: { children: ReactNode }) => <>{children}</>,
  SelectItem: ({ value, children }: { value: string; children: ReactNode }) => <option value={value}>{children}</option>,
}));

import McpServersPage from './page';

const tm = en.settings.mcpServers;
const ROW_MENU = 'Open row actions';

function connection(overrides: Record<string, unknown> = {}) {
  return {
    id: 'conn_1',
    provider: 'mcp_server',
    name: 'Docs server',
    status: 'active',
    settings: {
      transportType: 'streamable-http',
      url: 'https://mcp.example.com/api',
      authType: 'bearer',
      discoveredTools: [{ name: 'a', description: 'a' }, { name: 'b', description: 'b' }],
      lastDiscoveredAt: '2026-12-01T10:00:00.000Z',
    },
    lastError: null,
    connectedAt: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <McpServersPage />
    </QueryClientProvider>,
  );
}

async function openRowMenu(user: ReturnType<typeof userEvent.setup>, item: string) {
  await user.click(await screen.findByRole('button', { name: ROW_MENU }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

beforeEach(() => {
  for (const fn of [m.get, m.post, m.patch, m.del]) fn.mockReset();
  m.get.mockResolvedValue({ data: [] });
  m.post.mockResolvedValue({ data: {} });
  m.patch.mockResolvedValue({});
  m.del.mockResolvedValue({});
  m.toast.success.mockReset();
  m.toast.error.mockReset();
});

describe('McpServersPage', () => {
  it('keeps the headers and one line when no server is connected', async () => {
    renderPage();
    expect(await screen.findByText(tm.noServers)).toBeInTheDocument();
    expect(screen.getByText(tm.lastDiscovered)).toBeInTheDocument();
    expect(screen.queryByText(tm.connectedServers)).not.toBeInTheDocument();
  });

  it('lists only MCP connections with badges, url, last discovered and errors', async () => {
    m.get.mockResolvedValue({
      data: [
        connection({ status: 'error', lastError: 'Timed out' }),
        connection({ id: 'conn_2', name: null, status: 'pending', settings: null }),
        connection({ id: 'conn_3', name: 'Other', provider: 'slack' }),
        connection({ id: 'conn_4', name: 'Open', settings: { url: 'https://o.example.com', authType: 'none', discoveredTools: [{ name: 'x', description: 'x' }] } }),
      ],
    });
    renderPage();
    expect(await screen.findByText('Docs server')).toBeInTheDocument();
    expect(screen.getByText(tm.connectedServers)).toBeInTheDocument();
    expect(screen.queryByText('Other')).not.toBeInTheDocument();
    expect(screen.getByText(tm.authBadge.replace('{type}', 'bearer'))).toBeInTheDocument();
    expect(screen.getByText(tm.toolsCountPlural.replace('{count}', '2'))).toBeInTheDocument();
    expect(screen.getByText(tm.toolsCount)).toBeInTheDocument();
    expect(screen.getByText('Timed out')).toBeInTheDocument();
    expect(screen.getByText(tm.unnamed)).toBeInTheDocument();
    expect(screen.getByText(tm.noUrl)).toBeInTheDocument();
    expect(screen.getByText('https://mcp.example.com/api')).toBeInTheDocument();
    expect(screen.getAllByText('-').length).toBeGreaterThan(0);
  });

  describe('add dialog', () => {
    it('requires a name, then a url', async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByText(tm.noServers);
      await user.click(screen.getByRole('button', { name: tm.addServer }));
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: tm.dialog.add }));
      expect(m.toast.error).toHaveBeenCalledWith(tm.messages.nameRequired);
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.namePlaceholder), 'New');
      await user.click(within(dialog).getByRole('button', { name: tm.dialog.add }));
      expect(m.toast.error).toHaveBeenCalledWith(tm.messages.urlRequired);
      expect(m.post).not.toHaveBeenCalled();
    });

    it('creates a server without authentication', async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByText(tm.noServers);
      await user.click(screen.getByRole('button', { name: `layout-${tm.addServer}` }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).queryByPlaceholderText(tm.dialog.tokenPlaceholder)).not.toBeInTheDocument();
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.namePlaceholder), 'New');
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.urlPlaceholder), 'https://x.example.com');
      await user.click(within(dialog).getByRole('button', { name: tm.dialog.add }));
      await waitFor(() =>
        expect(m.post).toHaveBeenCalledWith('/integrations/connections', {
          provider: 'mcp_server',
          name: 'New',
          settings: { transportType: 'streamable-http', url: 'https://x.example.com', authType: 'none', headerName: undefined },
          accessToken: undefined,
        }),
      );
      await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(tm.messages.added));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });

    it('asks for a header name and value with custom-header auth', async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByText(tm.noServers);
      await user.click(screen.getByRole('button', { name: tm.addServer }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.namePlaceholder), 'New');
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.urlPlaceholder), 'https://x.example.com');
      await user.selectOptions(within(dialog).getByLabelText('auth-type'), 'header');
      expect(within(dialog).getByText(tm.dialog.headerValueLabel)).toBeInTheDocument();
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.headerNamePlaceholder), 'X-Key');
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.tokenPlaceholder), 'secret');
      await user.click(within(dialog).getByRole('button', { name: tm.dialog.add }));
      await waitFor(() =>
        expect(m.post).toHaveBeenCalledWith(
          '/integrations/connections',
          expect.objectContaining({
            settings: expect.objectContaining({ authType: 'header', headerName: 'X-Key' }),
            accessToken: 'secret',
          }),
        ),
      );
    });

    it('labels the secret by auth type', async () => {
      const user = userEvent.setup();
      renderPage();
      await screen.findByText(tm.noServers);
      await user.click(screen.getByRole('button', { name: tm.addServer }));
      const dialog = await screen.findByRole('dialog');
      await user.selectOptions(within(dialog).getByLabelText('auth-type'), 'bearer');
      expect(within(dialog).getByText(tm.dialog.tokenLabel)).toBeInTheDocument();
      await user.selectOptions(within(dialog).getByLabelText('auth-type'), 'api_key');
      expect(within(dialog).getByText(tm.dialog.apiKeyLabel)).toBeInTheDocument();
    });

    it('reports a failed create and closes on cancel', async () => {
      const user = userEvent.setup();
      m.post.mockRejectedValue(new Error('x'));
      renderPage();
      await screen.findByText(tm.noServers);
      await user.click(screen.getByRole('button', { name: tm.addServer }));
      const dialog = await screen.findByRole('dialog');
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.namePlaceholder), 'New');
      await user.type(within(dialog).getByPlaceholderText(tm.dialog.urlPlaceholder), 'https://x.example.com');
      await user.click(within(dialog).getByRole('button', { name: tm.dialog.add }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(tm.messages.addFailed));
      await user.click(within(dialog).getByRole('button', { name: tm.dialog.cancel }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    });
  });

  describe('row actions', () => {
    beforeEach(() => {
      m.get.mockResolvedValue({ data: [connection()] });
    });

    it('edits from a row click, prefilled, and updates', async () => {
      const user = userEvent.setup();
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Docs server' }));
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByRole('heading', { name: tm.dialog.editTitle })).toBeInTheDocument();
      expect(within(dialog).getByDisplayValue('https://mcp.example.com/api')).toBeInTheDocument();
      const name = within(dialog).getByDisplayValue('Docs server');
      await user.clear(name);
      await user.type(name, 'Renamed');
      await user.click(within(dialog).getByRole('button', { name: tm.dialog.save }));
      await waitFor(() =>
        expect(m.patch).toHaveBeenCalledWith(
          '/integrations/connections/conn_1',
          expect.objectContaining({ name: 'Renamed', accessToken: undefined }),
        ),
      );
      await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(tm.messages.updated));
    });

    it('opens the editor from the Edit menu item and reports a failed update', async () => {
      const user = userEvent.setup();
      m.patch.mockRejectedValue(new Error('x'));
      renderPage();
      await openRowMenu(user, tm.menu.edit);
      const dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: tm.dialog.save }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(tm.messages.updateFailed));
    });

    it('tests the connection: success', async () => {
      const user = userEvent.setup();
      m.post.mockResolvedValue({ data: { connected: true } });
      renderPage();
      await openRowMenu(user, tm.menu.testConnection);
      await waitFor(() => expect(m.post).toHaveBeenCalledWith('/integrations/connections/conn_1/test', {}));
      await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(tm.messages.connectionSuccess));
    });

    it('tests the connection: server error text, fallback and thrown', async () => {
      const user = userEvent.setup();
      m.post.mockResolvedValueOnce({ data: { connected: false, error: 'Bad cert' } });
      renderPage();
      await openRowMenu(user, tm.menu.testConnection);
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('Bad cert'));

      m.post.mockResolvedValueOnce({ data: { connected: false } });
      await openRowMenu(user, tm.menu.testConnection);
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(tm.messages.connectionFailed));

      m.toast.error.mockReset();
      m.post.mockRejectedValueOnce(new Error('net'));
      await openRowMenu(user, tm.menu.testConnection);
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(tm.messages.connectionFailed));
    });

    it('discovers tools and reports the count', async () => {
      const user = userEvent.setup();
      m.post.mockResolvedValue({ data: { tools: [{ name: 'a' }, { name: 'b' }, { name: 'c' }], lastDiscoveredAt: 'x' } });
      renderPage();
      await openRowMenu(user, tm.menu.discoverTools);
      await waitFor(() => expect(m.post).toHaveBeenCalledWith('/integrations/connections/conn_1/discover-tools', {}));
      await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(tm.messages.discoveredToolsPlural.replace('{count}', '3')));
    });

    it('reports a failed discovery, with the error message or a fallback', async () => {
      const user = userEvent.setup();
      m.post.mockRejectedValueOnce(new Error('Unreachable'));
      renderPage();
      await openRowMenu(user, tm.menu.discoverTools);
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith('Unreachable'));

      m.post.mockRejectedValueOnce('nope');
      await openRowMenu(user, tm.menu.discoverTools);
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(tm.messages.discoverToolsFailed));
    });

    it('removes a server once confirmed', async () => {
      const user = userEvent.setup();
      renderPage();
      await openRowMenu(user, tm.menu.remove);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText(tm.deleteDialog.title)).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: tm.deleteDialog.remove }));
      await waitFor(() => expect(m.del).toHaveBeenCalledWith('/integrations/connections/conn_1'));
      await waitFor(() => expect(m.toast.success).toHaveBeenCalledWith(tm.messages.removed));
    });

    it('keeps the server when the removal is cancelled or fails', async () => {
      const user = userEvent.setup();
      m.del.mockRejectedValue(new Error('x'));
      renderPage();
      await openRowMenu(user, tm.menu.remove);
      let dialog = await screen.findByRole('dialog');
      await user.click(within(dialog).getByRole('button', { name: tm.deleteDialog.remove }));
      await waitFor(() => expect(m.toast.error).toHaveBeenCalledWith(tm.messages.removeFailed));
      await user.click(within(dialog).getByRole('button', { name: tm.deleteDialog.cancel }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      await openRowMenu(user, tm.menu.remove);
      dialog = await screen.findByRole('dialog');
      expect(dialog).toBeInTheDocument();
    });
  });
});
