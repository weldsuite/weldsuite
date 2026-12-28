import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { toast } from 'sonner';
import { InviteMemberDialog } from './invite-member-dialog';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  get: vi.fn(),
  invite: vi.fn(),
  planMaxMembers: 10 as number | null,
  extraMembersLeft: 0,
  planLoaded: true,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: () => true }));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: [] }) }));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  usePlanLimits: () => ({
    data: mocks.planLoaded ? { data: { maxMembers: mocks.planMaxMembers, extraMembersLeft: mocks.extraMembersLeft } } : undefined,
    isSuccess: mocks.planLoaded,
  }),
}));
vi.mock('@/lib/api/use-app-api', () => {
  const client = { get: (path: string) => mocks.get(path) };
  const getClient = () => Promise.resolve(client);
  return {
    useAppApiClient: () => ({ getClient }),
    useAppApi: () => ({ teamMembers: { inviteMember: mocks.invite } }),
  };
});

const ti = en.common.inviteMember;

function respond(limits: { limit: number | null; current: number; atLimit: boolean; planName: string; asksAge?: boolean }) {
  mocks.get.mockImplementation((path: string) => {
    if (path === '/member-limits') return Promise.resolve({ data: limits });
    if (path === '/prepaid-seats') return Promise.resolve({ data: { prepaidSeats: 1, usedSeats: 1, availableSeats: 0, canAddMore: false } });
    if (path === '/roles') return Promise.resolve({ data: [{ id: 'role_member', name: 'Member', isSystemRole: true }] });
    return Promise.resolve({ data: [] });
  });
}

function renderDialog() {
  const onOpenChange = vi.fn();
  render(
    <I18nProvider initialLanguage="en">
      <InviteMemberDialog open onOpenChange={onOpenChange} />
    </I18nProvider>,
  );
  return onOpenChange;
}

beforeEach(() => {
  mocks.planMaxMembers = 10;
  mocks.extraMembersLeft = 0;
  mocks.planLoaded = true;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('InviteMemberDialog member limit states', () => {
  it('says all seats are in use and sends Add seats to the billing page when the plan allows more users', async () => {
    respond({ limit: 1, current: 1, atLimit: true, planName: 'Starter' });
    const onOpenChange = renderDialog();

    expect(await screen.findByText(ti.seatsInUseTitle)).toBeTruthy();
    expect(screen.queryByText(ti.memberLimitReached)).toBeNull();
    expect(screen.getByText(/Your Starter plan allows up to 10/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: ti.addSeats }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(mocks.push).toHaveBeenCalledWith('/settings/billing?action=buy-seats');
  });

  it('leaves out the plan sentence when the plan has no user cap', async () => {
    mocks.planMaxMembers = null;
    respond({ limit: 3, current: 3, atLimit: true, planName: 'Business' });
    renderDialog();

    expect(await screen.findByText(ti.seatsInUseTitle)).toBeTruthy();
    expect(screen.queryByText(/allows up to/)).toBeNull();
  });

  it('shows the plan cap and Upgrade plan when the limit is the plan maximum', async () => {
    respond({ limit: 10, current: 10, atLimit: true, planName: 'Starter' });
    renderDialog();

    expect(await screen.findByText(ti.memberLimitReached)).toBeTruthy();
    expect(screen.queryByText(ti.seatsInUseTitle)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: ti.upgradePlan }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/settings/plans'));
  });

  it('sends a full family to the extra members on the billing page', async () => {
    mocks.planMaxMembers = 6;
    mocks.extraMembersLeft = 4;
    respond({ limit: 6, current: 6, atLimit: true, planName: 'Family' });
    renderDialog();

    expect(await screen.findByText(new RegExp(ti.addExtraMember))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: ti.addExtraMemberButton }));
    expect(mocks.push).toHaveBeenCalledWith('/settings/billing?action=extra-member');
  });

  it('keeps the plan wording while the plan limits are not loaded', async () => {
    mocks.planLoaded = false;
    respond({ limit: 1, current: 1, atLimit: true, planName: 'Starter' });
    renderDialog();

    expect(await screen.findByText(ti.memberLimitReached)).toBeTruthy();
  });
});

describe('InviteMemberDialog in a private workspace', () => {
  const tg = ti.guardian;
  const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send 1 Invite' }));
  const fill = () => {
    fireEvent.change(screen.getByPlaceholderText(en.common.labels.email), { target: { value: 'noor@example.test' } });
    fireEvent.change(screen.getByPlaceholderText(en.common.labels.name), { target: { value: 'Noor' } });
  };

  it('invites a child only once a parent or guardian agrees', async () => {
    mocks.invite.mockResolvedValue({});
    respond({ limit: 6, current: 1, atLimit: false, planName: 'Family', asksAge: true });
    renderDialog();
    // Everyone joins as a member: there is no role to choose.
    await screen.findByRole('radio', { name: tg.child });
    expect(screen.queryByRole('combobox')).toBeNull();
    fill();

    send();
    expect(toast.error).toHaveBeenCalledWith(tg.ageMissing);
    fireEvent.click(await screen.findByRole('radio', { name: tg.child }));
    send();
    expect(toast.error).toHaveBeenCalledWith(tg.consentMissing);
    expect(mocks.invite).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: /I am the parent or guardian of Noor/ }));
    send();
    await waitFor(() =>
      expect(mocks.invite).toHaveBeenCalledWith({
        email: 'noor@example.test',
        name: 'Noor',
        roleId: 'role_member',
        underAge: true,
        guardianConsent: true,
      }),
    );
  });

  it('asks a business nothing', async () => {
    mocks.invite.mockResolvedValue({});
    respond({ limit: 6, current: 1, atLimit: false, planName: 'Starter' });
    renderDialog();
    // The role is chosen once the roles have loaded; typing waits for it.
    await waitFor(() => expect(screen.getByRole('combobox').textContent).toContain('Member'));
    fill();
    expect(screen.queryByRole('radio')).toBeNull();
    send();
    await waitFor(() =>
      expect(mocks.invite).toHaveBeenCalledWith({ email: 'noor@example.test', name: 'Noor', roleId: 'role_member' }),
    );
  });
});

describe('InviteMemberDialog half-filled rows (TASK-969)', () => {
  const room = { limit: 10, current: 1, atLimit: false, planName: 'Starter' };

  const fill = (row: number, email: string, name: string) => {
    fireEvent.change(screen.getAllByPlaceholderText(en.common.labels.email)[row], { target: { value: email } });
    fireEvent.change(screen.getAllByPlaceholderText(en.common.labels.name)[row], { target: { value: name } });
  };
  const send = () => fireEvent.click(document.querySelector('button[type="submit"]')!);

  async function openWithTwoRows() {
    respond(room);
    const onOpenChange = renderDialog();
    await screen.findAllByText('Member');
    fireEvent.click(screen.getByRole('button', { name: ti.addAnother }));
    return onOpenChange;
  }

  it('sends nothing and says which row misses a name', async () => {
    const onOpenChange = await openWithTwoRows();
    fill(0, 'ann@example.com', 'Ann');
    fill(1, 'bob@example.com', '');
    send();
    expect(await screen.findByText(ti.missing.name)).toBeInTheDocument();
    expect(mocks.invite).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('leaves an empty row out', async () => {
    mocks.invite.mockResolvedValue({});
    const onOpenChange = await openWithTwoRows();
    fill(0, 'ann@example.com', 'Ann');
    send();
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(mocks.invite).toHaveBeenCalledTimes(1);
  });

  it('keeps the invitations that failed in the window', async () => {
    mocks.invite.mockImplementation(({ email }: { email: string }) =>
      email === 'bob@example.com' ? Promise.reject(new Error('Already a member')) : Promise.resolve({}),
    );
    const onOpenChange = await openWithTwoRows();
    fill(0, 'ann@example.com', 'Ann');
    fill(1, 'bob@example.com', 'Bob');
    send();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getAllByPlaceholderText(en.common.labels.email).map((el) => (el as HTMLInputElement).value)).toEqual(['bob@example.com']);
  });
});
