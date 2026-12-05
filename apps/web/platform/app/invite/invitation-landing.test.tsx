/**
 * The invitation link where WeldSuite keeps the invitation (WeldID): the
 * invitation is shown before anything happens, signed out included, and the
 * workspace joined opens by the id the auth provider lists it under.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';
import { ApiError } from '@weldsuite/api-client';
import type { InvitationPreview } from '@/lib/api/invitation-preview';

interface FakeMembership {
  organization: { id: string; slug: string | null; name: string; organizationId?: string | null };
}

const auth = vi.hoisted(() => ({
  state: { isLoaded: true, isSignedIn: false as boolean },
  email: 'ann@acme.test' as string | null,
  redirectToSignIn: vi.fn(),
  signOut: vi.fn(),
  setActive: vi.fn(),
  revalidate: vi.fn(),
  memberships: [] as FakeMembership[],
  /** Which id `workspaceRefOf` picks: `workspace` is WeldID's membership mode. */
  workspaceIds: 'workspace' as 'workspace' | 'organization',
  /** WeldID signs people in; false: a customer's own provider (`IDENTITY_PROVIDER=oidc`). */
  weldId: true as boolean,
}));
vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ ...auth.state, signOut: auth.signOut }),
  useUser: () => ({ user: auth.email ? { primaryEmailAddress: { emailAddress: auth.email } } : null }),
  useOrganizationList: () => ({
    setActive: auth.setActive,
    userMemberships: { data: auth.memberships, revalidate: auth.revalidate },
  }),
  redirectToSignIn: auth.redirectToSignIn,
  getAccountUrl: () => 'https://auth.example.test/account',
  isWeldIdProvider: () => auth.weldId,
  workspaceRefOf: ({ organizationId, workspaceId }: { organizationId?: string | null; workspaceId?: string | null }) =>
    (auth.workspaceIds === 'workspace' ? workspaceId || organizationId : organizationId) || null,
}));

const queries = vi.hoisted(() => ({
  preview: { data: undefined as unknown, isLoading: false, isError: false },
  accept: vi.fn(),
}));
vi.mock('@/hooks/queries/use-settings-queries', () => ({
  useInvitationPreview: () => queries.preview,
  useAcceptInvitation: () => ({ mutateAsync: queries.accept }),
}));

import { InvitationLanding, landingStep, type LandingInput } from './invitation-landing';

const t = en.common.invite.landing;
const ORIGIN = 'http://localhost:3000';
const SEARCH = '?org_id=org_acme&invitation_id=inv_abc&email=ann%40acme.test&org_name=Acme';
const originalLocation = window.location;
let replace: ReturnType<typeof vi.fn>;
let assign: ReturnType<typeof vi.fn>;
let replaceState: ReturnType<typeof vi.spyOn>;

function at(search: string) {
  const url = new URL(`/invite${search}`, ORIGIN);
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, href: url.href, pathname: url.pathname, search: url.search, hash: '', replace, assign },
  });
}

const pending: InvitationPreview = {
  status: 'pending',
  workspaceName: 'Acme',
  workspaceImageUrl: null,
  inviterName: 'Gert van den Berg',
  role: 'member',
  inviteeEmail: 'ann@acme.test',
  expiresAt: '2026-12-06T12:00:00.000Z',
};

function showPreview(preview: Partial<InvitationPreview> | null) {
  queries.preview = { data: preview === null ? null : { ...pending, ...preview }, isLoading: false, isError: false };
}

function landing() {
  return render(<InvitationLanding invitationId="inv_abc" orgId="org_acme" orgName="Acme" email="ann@acme.test" />);
}

function refused(status: number, reason?: string) {
  return new ApiError('refused', status, { error: { code: 'X', message: 'refused', details: reason ? { reason } : undefined } });
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.state = { isLoaded: true, isSignedIn: false };
  auth.email = null;
  auth.memberships = [];
  auth.workspaceIds = 'workspace';
  auth.weldId = true;
  auth.revalidate.mockResolvedValue(undefined);
  auth.setActive.mockResolvedValue(undefined);
  queries.accept.mockResolvedValue({
    workspaceId: 'ws_acme',
    organizationId: 'org_acme',
    workspaceName: 'Acme',
    workspaceSlug: 'acme',
    role: 'MEMBER',
  });
  showPreview({});
  replace = vi.fn();
  assign = vi.fn();
  replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => undefined);
  at(SEARCH);
  window.sessionStorage.clear();
});

afterEach(() => {
  replaceState.mockRestore();
  Object.defineProperty(window, 'location', { configurable: true, value: originalLocation });
});

describe('landingStep', () => {
  const base: LandingInput = {
    authLoaded: true,
    signedIn: true,
    userEmail: 'ann@acme.test',
    preview: pending,
    previewLoading: false,
    inviteeEmail: 'ann@acme.test',
    outcome: 'idle',
  };
  const step = (overrides: Partial<LandingInput>) => landingStep({ ...base, ...overrides });

  it('waits for the session and the invitation', () => {
    expect(step({ authLoaded: false })).toBe('loading');
    expect(step({ previewLoading: true })).toBe('loading');
  });

  it('shows the invitation, signed out, instead of sending the invitee straight to sign in', () => {
    expect(step({ signedIn: false, userEmail: null })).toBe('signed-out');
  });

  it('offers to join as the invited address, whatever its case', () => {
    expect(step({})).toBe('join');
    expect(step({ userEmail: 'Ann@Acme.TEST' })).toBe('join');
    // Nothing to compare with: the acceptance decides.
    expect(step({ inviteeEmail: null })).toBe('join');
  });

  it('says another account is signed in before trying', () => {
    expect(step({ userEmail: 'bob@acme.test' })).toBe('wrong-account');
  });

  it('says where a closed invitation stands', () => {
    expect(step({ preview: { ...pending, status: 'expired' } })).toBe('expired');
    expect(step({ preview: { ...pending, status: 'revoked' } })).toBe('revoked');
    expect(step({ preview: { ...pending, status: 'accepted' } })).toBe('used');
    expect(step({ preview: null })).toBe('used');
    expect(step({ preview: { ...pending, status: 'expired' }, signedIn: false })).toBe('expired');
  });

  it('follows the acceptance once it has started', () => {
    expect(step({ outcome: 'joining' })).toBe('join');
    expect(step({ outcome: 'joined' })).toBe('joined');
    expect(step({ outcome: 'expired' })).toBe('expired');
    expect(step({ outcome: 'used' })).toBe('used');
    expect(step({ outcome: 'wrong_account' })).toBe('wrong-account');
    expect(step({ outcome: 'unverified' })).toBe('unverified');
    expect(step({ outcome: 'failed' })).toBe('failed');
  });

  it('shows the link details when the invitation cannot be read', () => {
    expect(step({ preview: undefined })).toBe('join');
    expect(step({ preview: undefined, signedIn: false })).toBe('signed-out');
  });
});

describe('InvitationLanding', () => {
  it('signed out: shows who invited to which workspace, then signs in with the invited address', async () => {
    landing();

    expect(screen.getByRole('heading', { level: 1, name: 'Acme' })).toBeInTheDocument();
    expect(screen.getByText('Gert van den Berg')).toBeInTheDocument();
    expect(screen.getByText(t.roles.member)).toBeInTheDocument();
    expect(screen.getAllByText('ann@acme.test').length).toBeGreaterThan(0);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t.signInToAccept }));
    expect(auth.redirectToSignIn).toHaveBeenCalledWith({
      intent: 'sign-in',
      returnTo: `/invite${SEARCH}&accept=1`,
      loginHint: 'ann@acme.test',
    });

    await user.click(screen.getByRole('button', { name: t.createAccount }));
    expect(auth.redirectToSignIn).toHaveBeenLastCalledWith({
      intent: 'sign-up',
      returnTo: `/invite${SEARCH}&accept=1`,
      loginHint: 'ann@acme.test',
    });
    expect(queries.accept).not.toHaveBeenCalled();
  });

  it('signed in as the invitee: joins with one click and opens the workspace by its slug', async () => {
    auth.state = { isLoaded: true, isSignedIn: true };
    auth.email = 'ann@acme.test';
    landing();

    expect(screen.getByText('ann@acme.test', { selector: 'span' })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: t.join.replace('{workspace}', 'Acme') }));

    expect(queries.accept).toHaveBeenCalledWith('inv_abc');
    expect(await screen.findByRole('heading', { name: t.joinedTitle })).toBeInTheDocument();
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/w/acme/'), { timeout: 3000 });
    // WeldID lists the workspace by workspaces.id: activated by that, never the organization id.
    expect(window.sessionStorage.getItem('weldsuite:pending-org')).toBe('ws_acme');
    expect(auth.revalidate).toHaveBeenCalled();
    expect(auth.setActive).toHaveBeenCalledWith({ organization: 'ws_acme', returnTo: '/w/acme/' });
  });

  it('activates by the organization id where the provider switches by organization', async () => {
    auth.workspaceIds = 'organization';
    auth.state = { isLoaded: true, isSignedIn: true };
    auth.email = 'ann@acme.test';
    landing();

    await userEvent.setup().click(screen.getByRole('button', { name: t.join.replace('{workspace}', 'Acme') }));

    await waitFor(() => expect(replace).toHaveBeenCalledWith('/w/acme/'), { timeout: 3000 });
    expect(auth.setActive).toHaveBeenCalledWith({ organization: 'org_acme', returnTo: '/w/acme/' });
  });

  it('back from a sign-in it started, accepts at once and drops accept=1 from the address', async () => {
    auth.state = { isLoaded: true, isSignedIn: true };
    auth.email = 'ann@acme.test';
    at(`${SEARCH}&accept=1`);
    landing();

    await waitFor(() => expect(queries.accept).toHaveBeenCalledTimes(1));
    expect(replaceState.mock.calls.at(-1)?.[2]).toBe(`/invite${SEARCH}`);
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/w/acme/'), { timeout: 3000 });
  });

  it('never accepts on arrival without being asked to', async () => {
    auth.state = { isLoaded: true, isSignedIn: true };
    auth.email = 'ann@acme.test';
    landing();

    expect(await screen.findByRole('button', { name: t.join.replace('{workspace}', 'Acme') })).toBeInTheDocument();
    expect(queries.accept).not.toHaveBeenCalled();
  });

  it('signed in as someone else: says so, and signs out back to this link', async () => {
    auth.state = { isLoaded: true, isSignedIn: true };
    auth.email = 'bob@acme.test';
    landing();

    expect(screen.getByRole('heading', { name: t.wrongAccountTitle })).toBeInTheDocument();
    expect(screen.getByText('bob@acme.test')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: t.signOutAndUse.replace('{email}', 'ann@acme.test') }));
    expect(auth.signOut).toHaveBeenCalledWith({ redirectUrl: `/invite${SEARCH}` });
    expect(queries.accept).not.toHaveBeenCalled();
  });

  it('an expired invitation names who to ask for a new one', () => {
    showPreview({ status: 'expired' });
    landing();

    expect(screen.getByRole('heading', { name: t.expiredTitle })).toBeInTheDocument();
    expect(screen.getByText('Gert van den Berg')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.goToWeldSuite })).toBeInTheDocument();
  });

  it('a withdrawn invitation says it was withdrawn', () => {
    showPreview({ status: 'revoked' });
    landing();
    expect(screen.getByRole('heading', { name: t.revokedTitle })).toBeInTheDocument();
  });

  it('a used invitation opens the workspace for a member of it', async () => {
    showPreview({ status: 'accepted' });
    auth.state = { isLoaded: true, isSignedIn: true };
    auth.email = 'ann@acme.test';
    auth.memberships = [
      { organization: { id: 'ws_appv', slug: 'app-verification', name: 'App verification', organizationId: 'org_appv' } },
      { organization: { id: 'ws_acme', slug: 'acme', name: 'Acme', organizationId: 'org_acme' } },
    ];
    landing();

    expect(screen.getByRole('heading', { name: t.alreadyMemberTitle.replace('{workspace}', 'Acme') })).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: t.openWorkspace.replace('{workspace}', 'Acme') }));
    expect(assign).toHaveBeenCalledWith('/w/acme/');
    expect(window.sessionStorage.getItem('weldsuite:pending-org')).toBe('ws_acme');
  });

  it('a used invitation, signed out, offers to sign in', () => {
    showPreview({ status: 'accepted' });
    landing();
    expect(screen.getByRole('heading', { name: t.usedTitle })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.signIn })).toBeInTheDocument();
  });

  it('says what to do when the acceptance is refused', async () => {
    auth.state = { isLoaded: true, isSignedIn: true };
    auth.email = 'ann@acme.test';
    queries.accept.mockRejectedValueOnce(refused(403, 'invitation_email_unverified'));
    const first = landing();
    await userEvent.setup().click(screen.getByRole('button', { name: t.join.replace('{workspace}', 'Acme') }));
    expect(await screen.findByRole('heading', { name: t.unverifiedTitle })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t.openAccount })).toHaveAttribute('href', 'https://auth.example.test/account');
    expect(document.body).toHaveTextContent(t.unverifiedDescription.replace('{email}', 'ann@acme.test'));
    first.unmount();

    // A customer's own provider: confirming the address may be its administrator's job.
    auth.weldId = false;
    queries.accept.mockRejectedValueOnce(refused(403, 'invitation_email_unverified'));
    const own = landing();
    await userEvent.setup().click(screen.getByRole('button', { name: t.join.replace('{workspace}', 'Acme') }));
    expect(await screen.findByRole('heading', { name: t.unverifiedTitle })).toBeInTheDocument();
    expect(document.body).toHaveTextContent(t.unverifiedDescriptionOwnProvider.replace('{email}', 'ann@acme.test'));
    own.unmount();

    queries.accept.mockRejectedValueOnce(new Error('offline'));
    landing();
    await userEvent.setup().click(screen.getByRole('button', { name: t.join.replace('{workspace}', 'Acme') }));
    expect(await screen.findByText(t.failed)).toBeInTheDocument();
    // Still on the invitation, ready to try again.
    expect(screen.getByRole('button', { name: t.join.replace('{workspace}', 'Acme') })).toBeEnabled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows the link's own details when the invitation can't be read", () => {
    queries.preview = { data: undefined, isLoading: false, isError: true };
    landing();
    expect(screen.getByRole('heading', { level: 1, name: 'Acme' })).toBeInTheDocument();
    expect(screen.getByText(t.youreInvitedToJoin)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.signInToAccept })).toBeInTheDocument();
  });
});
