/**
 * /onboarding: a signed-in person gets the setup, with the browser's guess at
 * their country for when the server can't tell it from the connection; anyone
 * else goes to the sign-in page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const state = vi.hoisted(() => ({
  auth: { isLoaded: true, userId: 'user_1' as string | null },
  replace: vi.fn(),
}));

vi.mock('@/lib/auth', () => ({ useAuth: () => state.auth }));
vi.mock('@/lib/router', () => ({ useRouter: () => ({ replace: state.replace }) }));
vi.mock('@weldsuite/ui/components/page-loader', () => ({ PageLoader: () => <p>Loading</p> }));
vi.mock('./onboarding-page-client', () => ({
  OnboardingPageClient: ({ browserCountry }: { browserCountry: string }) => <p>Setup, browser says {browserCountry}</p>,
}));

import OnboardingPage from './page';

describe('OnboardingPage', () => {
  beforeEach(() => {
    state.auth = { isLoaded: true, userId: 'user_1' };
    state.replace.mockReset();
  });
  afterEach(() => vi.restoreAllMocks());

  it("passes the browser's guess at the country to the setup", () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['nl-BE', 'en']);
    render(<OnboardingPage />);
    expect(screen.getByText('Setup, browser says BE')).toBeInTheDocument();
    expect(state.replace).not.toHaveBeenCalled();
  });

  it('sends someone who is signed out to the sign-in page', () => {
    state.auth = { isLoaded: true, userId: null };
    render(<OnboardingPage />);
    expect(screen.getByText('Loading')).toBeInTheDocument();
    expect(state.replace).toHaveBeenCalledWith('/auth/login');
  });
});
