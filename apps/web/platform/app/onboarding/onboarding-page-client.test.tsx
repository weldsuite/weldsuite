/**
 * /onboarding once a workspace exists: it shows provisioning until the
 * workspace is ready. A workspace this tab just created (the wizard, or the
 * create dialog on an OIDC provider, which comes back here after the
 * activation redirect) already has provisioning running, so the screen must
 * not start it again. Before one exists, the wizard's country picker starts
 * on the country the server finds for the connection.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { OnboardingPageClient } from './onboarding-page-client';

interface Membership {
  organization: { id: string; name: string; slug: string | null };
}

const state = vi.hoisted(() => ({
  orgId: null as string | null,
  memberships: [] as Membership[],
  setActive: vi.fn(),
  provisioned: false,
  requestCountry: { data: null as string | null, isLoading: false },
  signUpOptions: { data: undefined as { personal: object | null } | undefined, isLoading: false },
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ isLoaded: true, orgId: state.orgId }),
  useUser: () => ({ user: { firstName: 'Anna', lastName: 'de Vries', primaryEmailAddress: { emailAddress: 'anna@acme.test' } } }),
  useOrganizationList: () => ({
    isLoaded: true,
    setActive: state.setActive,
    userMemberships: { data: state.memberships },
  }),
}));
vi.mock('@/hooks/use-onboarding', () => ({
  useOnboardingStatus: () => ({ data: { completed: false }, isLoading: false }),
  useDatabaseStatus: () => ({ data: { provisioned: state.provisioned, migrated: state.provisioned } }),
  useUserAndOrgInfo: () => ({ data: undefined }),
  useAvailableApps: () => ({ data: [] }),
  useRequestCountry: () => state.requestCountry,
  useSignUpOptions: () => state.signUpOptions,
}));
vi.mock('@/lib/analytics', () => ({ track: vi.fn() }));
vi.mock('./skeletons', () => ({ OnboardingSkeleton: () => <p>Loading</p> }));
vi.mock('./components/onboarding-wizard', () => ({
  OnboardingWizard: ({
    detectedCountry,
    defaultRegion,
    personalOffer,
  }: {
    detectedCountry: string;
    defaultRegion: string;
    personalOffer: object | null;
  }) => (
    <div>
      <p>
        Wizard in {detectedCountry} ({defaultRegion})
      </p>
      {personalOffer && <p>For work or for myself</p>}
    </div>
  ),
}));
vi.mock('./components/provisioning-screen', () => ({
  ProvisioningScreen: ({ skipRetry = false }: { skipRetry?: boolean }) => (
    <p>{skipRetry ? 'Provisioning (already started)' : 'Provisioning (start it)'}</p>
  ),
}));

const PENDING_ORG_KEY = 'weldsuite:pending-org';
const membership = (id: string): Membership => ({ organization: { id, name: id, slug: null } });

beforeEach(() => {
  window.sessionStorage.clear();
  state.orgId = null;
  state.memberships = [];
  state.provisioned = false;
  state.requestCountry = { data: null, isLoading: false };
  state.signUpOptions = { data: undefined, isLoading: false };
  // The activation redirects (OIDC) or reloads: never settles in a test.
  state.setActive.mockReset().mockReturnValue(new Promise(() => {}));
});

afterEach(() => window.sessionStorage.clear());

describe('onboarding with a workspace', () => {
  it("doesn't start provisioning again for the workspace this tab just created", () => {
    window.sessionStorage.setItem(PENDING_ORG_KEY, 'org_new');
    state.orgId = 'org_new';
    render(<OnboardingPageClient browserCountry="NL" />);
    expect(screen.getByText('Provisioning (already started)')).toBeInTheDocument();
  });

  it('starts it for a workspace it found unfinished (a reload of a stuck one)', () => {
    window.sessionStorage.setItem(PENDING_ORG_KEY, 'org_other');
    state.orgId = 'org_new';
    render(<OnboardingPageClient browserCountry="NL" />);
    expect(screen.getByText('Provisioning (start it)')).toBeInTheDocument();
  });

  it('activates the workspace this tab just created rather than the first one', () => {
    window.sessionStorage.setItem(PENDING_ORG_KEY, 'org_new');
    state.memberships = [membership('org_old'), membership('org_new')];
    render(<OnboardingPageClient browserCountry="NL" />);
    expect(state.setActive).toHaveBeenCalledWith({ organization: 'org_new' });
  });

  it('activates the first workspace when none was just created (an invitee)', () => {
    state.memberships = [membership('org_old'), membership('org_new')];
    render(<OnboardingPageClient browserCountry="NL" />);
    expect(state.setActive).toHaveBeenCalledWith({ organization: 'org_old' });
  });
});

describe('the wizard country picker', () => {
  it('starts on the country the connection comes from, not the browser language', () => {
    state.requestCountry = { data: 'BE', isLoading: false };
    render(<OnboardingPageClient browserCountry="US" />);
    expect(screen.getByText('Wizard in BE (aws-eu-central-1)')).toBeInTheDocument();
  });

  it("falls back to the browser's guess when the server can't tell", () => {
    render(<OnboardingPageClient browserCountry="GB" />);
    expect(screen.getByText('Wizard in GB (aws-eu-west-2)')).toBeInTheDocument();
  });

  it("ignores a country the picker doesn't list", () => {
    state.requestCountry = { data: 'ZZ', isLoading: false };
    render(<OnboardingPageClient browserCountry="NL" />);
    expect(screen.getByText('Wizard in NL (aws-eu-central-1)')).toBeInTheDocument();
  });

  it('waits for the lookup, so the picker never jumps after it opens', () => {
    state.requestCountry = { data: null, isLoading: true };
    render(<OnboardingPageClient browserCountry="NL" />);
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(screen.queryByText(/Wizard/)).not.toBeInTheDocument();
  });
});

describe('signing up for private use', () => {
  it('is offered once the server says a plan for it is on sale', () => {
    state.signUpOptions = { data: { personal: { apps: null, defaultApps: null } }, isLoading: false };
    render(<OnboardingPageClient browserCountry="NL" />);
    expect(screen.getByText('For work or for myself')).toBeInTheDocument();
  });

  it("isn't offered when the server says no, or can't say", () => {
    const { rerender } = render(<OnboardingPageClient browserCountry="NL" />);
    expect(screen.getByText(/Wizard in/)).toBeInTheDocument();
    expect(screen.queryByText('For work or for myself')).not.toBeInTheDocument();
    state.signUpOptions = { data: { personal: null }, isLoading: false };
    rerender(<OnboardingPageClient browserCountry="NL" />);
    expect(screen.queryByText('For work or for myself')).not.toBeInTheDocument();
  });

  it('waits for the answer, so the first question never changes under the person', () => {
    state.signUpOptions = { data: undefined, isLoading: true };
    render(<OnboardingPageClient browserCountry="NL" />);
    expect(screen.getByText('Loading')).toBeInTheDocument();
  });
});
