/**
 * Creating a workspace from a country a partner serves: the server answers
 * 409 PARTNER_TERRITORY and creates nothing, so the dialog shows who provides
 * WeldSuite there instead of an error.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { ApiError } from '@weldsuite/api-client';
import { clearAuthImplementation, setAuthImplementation, type AuthImplementation } from '@/lib/auth';
import { CreateWorkspaceDialog } from './create-workspace-dialog';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  finalize: vi.fn(),
  submitRequest: vi.fn(),
  setActive: vi.fn(),
  requestCountry: null as string | null,
  personal: null as { apps: string[] | null; defaultApps: string[] | null } | null,
}));

vi.mock('@/hooks/use-onboarding', () => ({
  useDatabaseStatus: () => ({ data: undefined }),
  useCreateWorkspace: () => ({ mutateAsync: mocks.create }),
  useFinalizeOnboarding: () => ({ mutateAsync: mocks.finalize }),
  useAvailableApps: () => ({
    isLoading: false,
    data: [
      { code: 'weldcrm', name: 'WeldCRM', description: '', icon: 'Users', category: 'sales', path: '/weldcrm' },
      { code: 'weldcalendar', name: 'WeldCalendar', description: '', icon: 'Calendar', category: 'work', path: '/weldcalendar' },
    ],
  }),
  useRequestCountry: () => ({ data: mocks.requestCountry }),
  useSignUpOptions: () => ({ data: { personal: mocks.personal }, isLoading: false }),
}));
vi.mock('@/hooks/queries/use-partner-queries', () => ({
  useSubmitPartnerRequest: () => ({ mutateAsync: mocks.submitRequest, isPending: false }),
}));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useOrganizationList: () => ({ setActive: mocks.setActive, userMemberships: { revalidate: vi.fn() } }),
  useUser: () => ({ user: { firstName: 'Jane', lastName: 'Doe', primaryEmailAddress: { emailAddress: 'jane@customer.example' } } }),
}));

const territoryError = new ApiError('WeldSuite in Brazil is provided by Acme Partner', 409, {
  error: {
    code: 'PARTNER_TERRITORY',
    message: 'WeldSuite in Brazil is provided by Acme Partner',
    details: {
      country: 'BR',
      partner: {
        id: 'ptr_1',
        name: 'Acme Partner',
        logoUrl: null,
        websiteUrl: 'https://partner.example',
        supportEmail: 'help@partner.example',
        supportUrl: null,
      },
    },
  },
});

function renderDialog() {
  return render(
    <I18nProvider initialLanguage="en">
      <CreateWorkspaceDialog open onOpenChange={() => {}} />
    </I18nProvider>,
  );
}

async function fillAndCreate() {
  await userEvent.type(await screen.findByLabelText(/workspace name/i), 'Acme Industries');
  await userEvent.click(screen.getByRole('button', { name: /^create workspace$/i }));
}

describe('CreateWorkspaceDialog for private use', () => {
  const button = () => screen.getByRole('button', { name: /^create workspace$/i });
  const sent = () => mocks.create.mock.calls[0]![0] as Record<string, unknown>;

  beforeEach(() => {
    mocks.create.mockReset().mockRejectedValue(new Error('stop here'));
    mocks.requestCountry = 'NL';
    mocks.personal = { apps: ['weldcalendar'], defaultApps: ['weldcalendar'] };
  });
  afterEach(() => {
    mocks.personal = null;
  });

  it('asks who the workspace is for before it can be created', async () => {
    renderDialog();
    await userEvent.type(await screen.findByLabelText(/workspace name/i), 'Acme Industries');

    expect(screen.getByRole('group', { name: 'What is this workspace for?' })).toBeInTheDocument();
    expect(button()).toBeDisabled();
    await userEvent.click(screen.getByRole('radio', { name: 'For work' }));
    await userEvent.click(button());

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ name: 'Acme Industries', audience: 'work', selectedApps: ['weldcrm'] });
  });

  it("creates one for private use with the person's own name and the apps of those plans", async () => {
    renderDialog();
    await userEvent.click(await screen.findByRole('radio', { name: 'For myself' }));
    await userEvent.click(button());

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(sent()).toMatchObject({ name: 'Jane Doe', audience: 'personal', selectedApps: ['weldcalendar'] });
  });

  it("doesn't ask while no plan for private people is on sale", async () => {
    mocks.personal = null;
    renderDialog();
    await fillAndCreate();

    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect(sent()).not.toHaveProperty('audience');
  });
});

describe('CreateWorkspaceDialog and partner territories', () => {
  beforeEach(() => {
    mocks.create.mockReset();
    mocks.submitRequest.mockReset();
    mocks.requestCountry = null;
  });

  it('activates the new workspace, returning to /onboarding where the provider switches by redirect', async () => {
    mocks.create.mockResolvedValue({ success: true, organizationId: 'org_new', workspaceId: 'ws_new', ready: false });
    mocks.setActive.mockReset().mockResolvedValue(undefined);
    window.sessionStorage.clear();
    renderDialog();
    await fillAndCreate();

    await waitFor(() =>
      expect(mocks.setActive).toHaveBeenCalledWith({ organization: 'org_new', returnTo: '/onboarding' }),
    );
    // /onboarding reads it to show provisioning without starting it again.
    expect(window.sessionStorage.getItem('weldsuite:pending-org')).toBe('org_new');
    window.sessionStorage.clear();
  });

  it('activates the new workspace by workspaces.id in membership mode (WeldID), so its URL gets the slug', async () => {
    // WeldID lists workspaces from WeldSuite's directory, keyed by
    // workspaces.id: the organization id matched none of them and stayed in
    // the URL instead of the slug.
    setAuthImplementation({ workspaceIds: 'workspace' } as AuthImplementation);
    try {
      mocks.create.mockResolvedValue({ success: true, organizationId: 'org_new', workspaceId: 'ws_new', ready: false });
      mocks.setActive.mockReset().mockResolvedValue(undefined);
      window.sessionStorage.clear();
      renderDialog();
      await fillAndCreate();

      await waitFor(() =>
        expect(mocks.setActive).toHaveBeenCalledWith({ organization: 'ws_new', returnTo: '/onboarding' }),
      );
      expect(window.sessionStorage.getItem('weldsuite:pending-org')).toBe('ws_new');
    } finally {
      clearAuthImplementation();
      window.sessionStorage.clear();
    }
  });

  it('sends the chosen country with the new workspace', async () => {
    mocks.create.mockRejectedValue(new Error('stop here'));
    renderDialog();
    await fillAndCreate();

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    const body = mocks.create.mock.calls[0]![0] as { name: string; country?: string; selectedApps: string[] };
    expect(body.name).toBe('Acme Industries');
    expect(body.selectedApps).toEqual(['weldcrm']);
    // Pre-filled from the browser locale; always an ISO-2 code.
    expect(body.country).toMatch(/^[A-Z]{2}$/);
  });

  it('starts on the country the connection comes from', async () => {
    mocks.requestCountry = 'BE';
    mocks.create.mockRejectedValue(new Error('stop here'));
    renderDialog();
    await fillAndCreate();

    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
    expect((mocks.create.mock.calls[0]![0] as { country?: string }).country).toBe('BE');
  });

  it('shows the partner screen on 409 PARTNER_TERRITORY instead of an error', async () => {
    mocks.create.mockRejectedValue(territoryError);
    renderDialog();
    await fillAndCreate();

    expect(
      await screen.findByRole('heading', { name: 'WeldSuite in Brazil is provided by Acme Partner' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'help@partner.example' })).toBeInTheDocument();
    // The form is gone; the person is not left looking at a failed "Create".
    expect(screen.queryByRole('button', { name: /^create workspace$/i })).toBeNull();
  });

  it('files a request with the typed company and the chosen apps, then confirms it', async () => {
    mocks.create.mockRejectedValue(territoryError);
    mocks.submitRequest.mockResolvedValue({ data: { id: 'pwr_1' } });
    renderDialog();
    await fillAndCreate();

    await screen.findByRole('heading', { name: /provided by Acme Partner/ });
    await userEvent.click(screen.getByRole('button', { name: 'Send request' }));

    await waitFor(() =>
      expect(mocks.submitRequest).toHaveBeenCalledWith({
        companyName: 'Acme Industries',
        country: 'BR',
        selectedApps: ['weldcrm'],
      }),
    );
    expect(await screen.findByText('Request sent')).toBeInTheDocument();
  });

  it('goes back to the form with the typed name intact', async () => {
    mocks.create.mockRejectedValue(territoryError);
    renderDialog();
    await fillAndCreate();
    await screen.findByRole('heading', { name: /provided by Acme Partner/ });

    await userEvent.click(screen.getByRole('button', { name: 'Back' }));

    expect(await screen.findByLabelText(/workspace name/i)).toHaveValue('Acme Industries');
  });
});
