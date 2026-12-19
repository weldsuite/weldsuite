import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { I18nProvider } from '@weldsuite/i18n/provider';

const client = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: async () => client }) }));

const auth = vi.hoisted(() => ({
  search: '',
  setActive: vi.fn(),
  memberships: [] as { organization: { id: string; name: string } }[],
}));
vi.mock('@/lib/router', () => ({ useSearchParams: () => new URLSearchParams(auth.search) }));
vi.mock('@/lib/auth', () => ({
  useOrganization: () => ({ organization: { id: 'ws_acme', name: 'Acme' } }),
  useUser: () => ({ user: { primaryEmailAddress: { emailAddress: 'anna@acme.test' } } }),
  useOrganizationList: () => ({ setActive: auth.setActive, userMemberships: { data: auth.memberships } }),
}));

import CliAuthPage from './page';

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider initialLanguage="en">
        <CliAuthPage />
      </I18nProvider>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  const proto = window.HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.hasPointerCapture ??= () => false;
  proto.setPointerCapture ??= () => undefined;
  proto.releasePointerCapture ??= () => undefined;
  proto.scrollIntoView ??= () => undefined;
});

beforeEach(() => {
  auth.search = '?code=abcdef12';
  auth.memberships = [];
  auth.setActive.mockReset();
  client.post.mockReset().mockResolvedValue({ data: { approved: true } });
});

afterEach(cleanup);

describe('CliAuthPage', () => {
  it('takes the code from the link, formatted as the terminal shows it', () => {
    renderPage();

    expect(screen.getByRole('heading', { name: 'Sign in to the Weld CLI' })).toBeInTheDocument();
    expect(screen.getByLabelText('Code from your terminal')).toHaveValue('ABCD-EF12');
    expect(screen.getByText('Acme')).toBeInTheDocument();
    expect(screen.getByText('Signed in as anna@acme.test')).toBeInTheDocument();
    expect(document.title).toBe('Weld CLI sign-in');
  });

  it('authorizes the code and says to go back to the terminal', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.click(screen.getByRole('button', { name: 'Authorize the CLI' }));

    await waitFor(() => expect(client.post).toHaveBeenCalledWith('/cli-auth/approve', { userCode: 'ABCD-EF12' }));
    expect(await screen.findByText('The CLI is signed in')).toBeInTheDocument();
    expect(screen.getByLabelText('Code from your terminal')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Authorize the CLI' })).not.toBeInTheDocument();
  });

  it('formats a typed code and shows why it was refused', async () => {
    const user = userEvent.setup();
    auth.search = '';
    client.post.mockRejectedValue(new Error('This code has expired'));
    renderPage();

    await user.type(screen.getByLabelText('Code from your terminal'), 'wxyz9876');
    expect(screen.getByLabelText('Code from your terminal')).toHaveValue('WXYZ-9876');
    await user.click(screen.getByRole('button', { name: 'Authorize the CLI' }));

    expect(await screen.findByText("The CLI couldn't be authorized")).toBeInTheDocument();
    expect(screen.getByText('This code has expired')).toBeInTheDocument();
  });

  it('switches workspace and comes back with the code', async () => {
    const user = userEvent.setup();
    auth.memberships = [
      { organization: { id: 'ws_acme', name: 'Acme' } },
      { organization: { id: 'ws_globex', name: 'Globex' } },
    ];
    renderPage();

    await user.click(screen.getByRole('combobox', { name: 'Workspace' }));
    await user.click(await screen.findByRole('option', { name: 'Globex' }));

    expect(auth.setActive).toHaveBeenCalledWith({
      organization: 'ws_globex',
      returnTo: '/cli-auth?code=ABCD-EF12',
    });
  });
});
