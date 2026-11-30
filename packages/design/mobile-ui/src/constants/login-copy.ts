/**
 * Copy for the hosted sign-in screen's heading, in every language the mobile
 * apps ship. An app picks a catalog with `language` and can still override
 * single strings through `copy`. The server and sign-in buttons' copy is in
 * `server-copy.ts`.
 */

export interface LoginScreenCopy {
  signInTitle: string;
  subtitle: string;
}

export type LoginLanguage = 'en' | 'nl';

const en: LoginScreenCopy = {
  signInTitle: 'Sign in to your account',
  subtitle: 'Sign in to access your workspace',
};

const nl: LoginScreenCopy = {
  signInTitle: 'Log in op je account',
  subtitle: 'Log in om je werkruimte te openen',
};

export const LOGIN_COPY: Record<LoginLanguage, LoginScreenCopy> = { en, nl };
