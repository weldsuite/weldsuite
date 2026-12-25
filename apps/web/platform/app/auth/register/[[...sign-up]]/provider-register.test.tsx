/**
 * `/auth/register` on an OIDC provider (EU): the screens Global shows, over
 * the backend's `/api/sign-in` (mocked here at `sign-in-api`).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { en } from '@weldsuite/i18n/locales/en';

const auth = vi.hoisted(() => ({ redirectToSignIn: vi.fn() }));
vi.mock('@/lib/auth', () => ({
  usesBrowserSignIn: () => false,
  redirectToSignIn: auth.redirectToSignIn,
  completeSignIn: vi.fn(),
  getAccountUrl: () => undefined,
}));

const api = vi.hoisted(() => {
  class SignInError extends Error {
    code: string;
    constructor(code: string) {
      super(code);
      this.code = code;
    }
  }
  return {
    SignInError,
    loadPasswordPolicy: vi.fn(),
    signUp: vi.fn(),
    loadNewAddressOffer: vi.fn(),
    checkNewAddress: vi.fn(),
    signUpWithNewAddress: vi.fn(),
    verifyEmailAddress: vi.fn(),
    resendEmailVerification: vi.fn(),
  };
});
vi.mock('@/lib/auth/oidc/sign-in-api', () => api);

const router = vi.hoisted(() => ({ search: '' }));
vi.mock('@/lib/router', () => ({
  useSearchParams: () => new URLSearchParams(router.search),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  Link: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { ProviderRegisterPage } from './provider-register';

const t = en.common.auth;
const REQUEST = 'V2_300000000000000100';

// jsdom lays nothing out; the code field (input-otp) asks where its slots are.
document.elementFromPoint = () => null;

// input-otp re-syncs the caret on timers it never clears (0, 10 and 50 ms after each
// change). Let them run before the file's DOM is torn down, or one fires into a
// missing `window` and fails the run with an unhandled error.
afterAll(() => new Promise<void>((resolve) => setTimeout(resolve, 100)));

const originalLocation = window.location;
let replace: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  router.search = `authRequest=${REQUEST}`;
  // Zitadel's default rules: a symbol on top of Global's four.
  api.loadPasswordPolicy.mockResolvedValue({ minLength: 8, uppercase: true, lowercase: true, number: true, symbol: true });
  api.loadNewAddressOffer.mockResolvedValue({ available: false, domain: null, challenge: null });
  window.sessionStorage.clear();
  replace = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...originalLocation, replace },
  });
});

async function fillIn(user: ReturnType<typeof userEvent.setup>, password: string) {
  await user.type(screen.getByLabelText(t.register.firstNameLabel), 'Jane');
  await user.type(screen.getByLabelText(t.register.lastNameLabel), 'Doe');
  await user.type(screen.getByLabelText(t.register.emailLabel), 'jane@acme.test');
  await user.type(screen.getByLabelText(t.register.passwordLabel), password);
  await user.type(screen.getByLabelText(t.register.confirmPasswordLabel), password);
}

describe('ProviderRegisterPage', () => {
  it('asks the provider for sign-up when no sign-in is in progress', async () => {
    router.search = '';
    render(<ProviderRegisterPage />);

    await waitFor(() => expect(auth.redirectToSignIn).toHaveBeenCalledWith({ intent: 'sign-up', returnTo: '/' }));
    expect(screen.queryByRole('heading', { name: t.register.title })).not.toBeInTheDocument();
  });

  it("shows Global's form, without Google, and links back to this same sign-in", async () => {
    render(<ProviderRegisterPage />);

    expect(screen.getByRole('heading', { name: t.register.title })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t.register.continueWithGoogle })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: t.register.signIn })).toHaveAttribute(
      'href',
      `/auth/login?authRequest=${REQUEST}&intent=sign-in`,
    );
  });

  it('checks the password against the provider’s rules, not Global’s', async () => {
    const user = userEvent.setup();
    render(<ProviderRegisterPage />);
    await waitFor(() => expect(api.loadPasswordPolicy).toHaveBeenCalled());

    // Fine on Global; the provider also wants a symbol.
    await fillIn(user, 'Secret123');

    expect(await screen.findByText(t.resetPassword.requirements.oneSymbol)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.register.createAccount })).toBeDisabled();
    expect(api.signUp).not.toHaveBeenCalled();
  });

  it('creates the account, verifies the address with the emailed code, and signs in', async () => {
    const user = userEvent.setup();
    api.signUp.mockResolvedValue({
      status: 'needs_email_verification',
      email: 'jane@acme.test',
      code: { length: 6, charset: 'alphanumeric' },
    });
    api.verifyEmailAddress.mockResolvedValue({ status: 'complete', redirectUrl: '/auth/sso-callback?code=c' });
    render(<ProviderRegisterPage />);
    await waitFor(() => expect(api.loadPasswordPolicy).toHaveBeenCalled());

    await fillIn(user, 'Secret123!');
    await user.click(screen.getByRole('button', { name: t.register.createAccount }));

    await waitFor(() =>
      expect(api.signUp).toHaveBeenCalledWith(REQUEST, {
        firstName: 'Jane',
        lastName: 'Doe',
        email: 'jane@acme.test',
        password: 'Secret123!',
      }),
    );
    expect(await screen.findByRole('heading', { name: t.register.verify.title })).toBeInTheDocument();

    await user.type(screen.getByRole('textbox'), 'ABC123');

    await waitFor(() => expect(api.verifyEmailAddress).toHaveBeenCalledWith(REQUEST, 'ABC123'));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/auth/sso-callback?code=c'));
  });

  it('says so when the address already has an account', async () => {
    const user = userEvent.setup();
    api.signUp.mockRejectedValue(new api.SignInError('EMAIL_TAKEN'));
    render(<ProviderRegisterPage />);
    await waitFor(() => expect(api.loadPasswordPolicy).toHaveBeenCalled());

    await fillIn(user, 'Secret123!');
    await user.click(screen.getByRole('button', { name: t.register.createAccount }));

    expect(await screen.findByText(t.identityProvider.emailTaken)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: t.register.createAccount })).toBeEnabled();
  });

  it('sends the code again on request', async () => {
    const user = userEvent.setup();
    api.signUp.mockResolvedValue({
      status: 'needs_email_verification',
      email: 'jane@acme.test',
      code: { length: 6, charset: 'alphanumeric' },
    });
    api.resendEmailVerification.mockResolvedValue(undefined);
    render(<ProviderRegisterPage />);
    await waitFor(() => expect(api.loadPasswordPolicy).toHaveBeenCalled());
    await fillIn(user, 'Secret123!');
    await user.click(screen.getByRole('button', { name: t.register.createAccount }));
    await screen.findByRole('heading', { name: t.register.verify.title });

    await user.click(screen.getByRole('button', { name: new RegExp(t.register.verify.resend) }));

    await waitFor(() => expect(api.resendEmailVerification).toHaveBeenCalledWith(REQUEST));
  });
});

describe('signing up without an email address', () => {
  const offer = { available: true, domain: 'weldmail.test', challenge: null };
  const redirectUrl = 'https://app.test/auth/sso-callback?code=1';

  async function chooseAddress(user: ReturnType<typeof userEvent.setup>, name: string) {
    await user.click(await screen.findByRole('button', { name: t.register.newAddress.noEmail }));
    await user.type(screen.getByLabelText(t.register.newAddress.addressLabel), name);
    await user.type(screen.getByLabelText(t.register.passwordLabel), 'Secret123!');
    await user.type(screen.getByLabelText(t.register.confirmPasswordLabel), 'Secret123!');
  }

  it('is not offered where no new addresses are handed out', async () => {
    render(<ProviderRegisterPage />);
    await waitFor(() => expect(api.loadNewAddressOffer).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: t.register.newAddress.noEmail })).not.toBeInTheDocument();
  });

  it('chooses a new address and goes on once the recovery code is saved', async () => {
    api.loadNewAddressOffer.mockResolvedValue(offer);
    api.checkNewAddress.mockResolvedValue({ available: true, email: 'jane.doe@weldmail.test', reason: null });
    api.signUpWithNewAddress.mockResolvedValue({
      status: 'complete',
      redirectUrl,
      email: 'jane.doe@weldmail.test',
      recoveryCode: 'AAAAA-BBBBB-CCCCC-DDDDD-EEEEE',
    });
    const user = userEvent.setup();
    render(<ProviderRegisterPage />);
    await chooseAddress(user, 'jane.doe');
    expect(screen.queryByLabelText(t.register.emailLabel)).not.toBeInTheDocument();
    expect(
      await screen.findByText(t.register.newAddress.available.replace('{email}', 'jane.doe@weldmail.test')),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: t.register.createAccount }));

    expect(await screen.findByText('AAAAA-BBBBB-CCCCC-DDDDD-EEEEE')).toBeInTheDocument();
    expect(api.signUpWithNewAddress).toHaveBeenCalledWith(REQUEST, {
      firstName: '',
      lastName: '',
      name: 'jane.doe',
      password: 'Secret123!',
    });
    expect(replace).not.toHaveBeenCalled();
    const goOn = screen.getByRole('button', { name: t.recoveryCode.continue });
    expect(goOn).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: t.recoveryCode.saved }));
    await user.click(goOn);
    expect(replace).toHaveBeenCalledWith(redirectUrl);
  });

  it('says why a name is refused, while typing and on sign-up', async () => {
    api.loadNewAddressOffer.mockResolvedValue(offer);
    api.checkNewAddress.mockResolvedValue({ available: false, email: null, reason: 'reserved' });
    api.signUpWithNewAddress.mockRejectedValue(new api.SignInError('ADDRESS_TAKEN'));
    const user = userEvent.setup();
    render(<ProviderRegisterPage />);
    await chooseAddress(user, 'support');
    expect(await screen.findByText(t.register.newAddress.reserved)).toBeInTheDocument();
    expect(screen.getByLabelText(t.register.newAddress.addressLabel)).toHaveAttribute('aria-invalid', 'true');
    await user.click(screen.getByRole('button', { name: t.register.createAccount }));
    expect(await screen.findByText(t.register.newAddress.taken)).toBeInTheDocument();
  });
});
