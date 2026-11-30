// Covers the shared sign-in copy from @weldsuite/mobile-ui, which has no
// test setup of its own.
import { LOGIN_COPY } from '@weldsuite/mobile-ui/constants/login-copy';

describe('login copy', () => {
  it('has a Dutch string for every English one', () => {
    expect(Object.keys(LOGIN_COPY.nl).sort()).toEqual(Object.keys(LOGIN_COPY.en).sort());
    expect(LOGIN_COPY.nl.signInTitle).not.toBe(LOGIN_COPY.en.signInTitle);
  });
});
