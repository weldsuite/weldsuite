import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import { InviteMemberDialog } from './invite-member-dialog';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  get: vi.fn(),
  planMaxMembers: 10 as number | null,
  planLoaded: true,
}));

vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/edition', () => ({ isFeatureAvailable: () => true }));
vi.mock('@/hooks/use-installed-apps', () => ({ useInstalledApps: () => ({ data: [] }) }));
vi.mock('@/hooks/queries/use-billing-queries', () => ({
  usePlanLimits: () => ({
    data: mocks.planLoaded ? { data: { maxMembers: mocks.planMaxMembers } } : undefined,
    isSuccess: mocks.planLoaded,
  }),
}));
vi.mock('@/lib/api/use-app-api', () => {
  const client = { get: (path: string) => mocks.get(path) };
  const getClient = () => Promise.resolve(client);
  return {
    useAppApiClient: () => ({ getClient }),
    useAppApi: () => ({ teamMembers: { inviteMember: vi.fn() } }),
  };
});

const ti = en.common.inviteMember;

function respond(limits: { limit: number | null; current: number; atLimit: boolean; planName: string }) {
  mocks.get.mockImplementation((path: string) => {
    if (path === '/member-limits') return Promise.resolve({ data: limits });
    if (path === '/prepaid-seats') return Promise.resolve({ data: { prepaidSeats: 1, usedSeats: 1, availableSeats: 0, canAddMore: false } });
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

  it('keeps the plan wording while the plan limits are not loaded', async () => {
    mocks.planLoaded = false;
    respond({ limit: 1, current: 1, atLimit: true, planName: 'Starter' });
    renderDialog();

    expect(await screen.findByText(ti.memberLimitReached)).toBeTruthy();
  });
});
