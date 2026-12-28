/** The welcome page sends everyone on: to the app, to onboarding or to sign-in, unless sign-in came back with an error. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { WEBSITE_URL } from '@/lib/constants/legal';

const env = vi.hoisted(() => ({
  auth: { userId: null as string | null, orgId: null as string | null, isLoaded: true },
  query: '',
  router: { push: vi.fn(), replace: vi.fn() },
}));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => env.auth,
}));
vi.mock('@/lib/router', () => ({
  useRouter: () => env.router,
  useSearchParams: () => new URLSearchParams(env.query),
}));
vi.mock('../onboarding/skeletons', () => ({ WelcomeSkeleton: () => <p>skeleton</p> }));
vi.mock('@/app/onboarding/components/onboarding-frame', () => ({
  OnboardingFrame: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

import WelcomePage from './page';

const t = en.common.welcome;

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  env.auth = { userId: null, orgId: null, isLoaded: true };
  env.query = '';
});
afterEach(() => {
  vi.useRealTimers();
});

const wait = () => act(() => vi.advanceTimersByTime(1000));

describe('the welcome page', () => {
  it('waits until it knows who is there', () => {
    env.auth.isLoaded = false;
    render(<WelcomePage />);
    wait();
    expect(screen.getByText('skeleton')).toBeInTheDocument();
    expect(env.router.push).not.toHaveBeenCalled();
    expect(env.router.replace).not.toHaveBeenCalled();
  });

  it.each([
    ['the app with a workspace', 'org_1', '/'],
    ['onboarding without one', null, '/onboarding'],
  ])('sends someone who is signed in to %s', (_, orgId, path) => {
    env.auth = { userId: 'user_1', orgId, isLoaded: true };
    render(<WelcomePage />);
    wait();
    expect(env.router.replace).toHaveBeenCalledExactlyOnceWith(path);
    expect(env.router.push).not.toHaveBeenCalled();
  });

  it('sends a visitor to sign in after a moment', () => {
    render(<WelcomePage />);
    expect(env.router.push).not.toHaveBeenCalled();
    wait();
    expect(env.router.push).toHaveBeenCalledExactlyOnceWith('/auth/login');
  });

  it('does not go on after leaving the page', () => {
    render(<WelcomePage />).unmount();
    wait();
    expect(env.router.push).not.toHaveBeenCalled();
  });
});

describe('a sign-in that came back with an error', () => {
  it('stays on the page, says what happened and tries again when asked', () => {
    env.query = 'error=access_denied&error_description=You+cancelled.';
    render(<WelcomePage />);
    wait();
    expect(env.router.push).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: t.errorTitle })).toBeInTheDocument();
    expect(screen.getByText(`You cancelled. ${t.errorHint}`)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: t.backToWebsite })).toHaveAttribute('href', WEBSITE_URL);

    fireEvent.click(screen.getByRole('button', { name: t.tryAgain }));
    expect(env.router.push).toHaveBeenCalledExactlyOnceWith('/auth/login');
  });

  it('has words of its own when none were sent', () => {
    env.query = 'error=access_denied';
    render(<WelcomePage />);
    expect(screen.getByText(t.invitationError)).toBeInTheDocument();
  });
});
