/**
 * The auth facade's shapes: what the platform reads about the signed-in
 * person and their workspaces, whoever signed them in.
 *
 * They are the subset of Clerk's hook results the app actually uses (an
 * inventory of every `@clerk/clerk-react` import fed them), so the Clerk
 * implementation passes Clerk's own objects through untouched and Global
 * behaves exactly as before. The OIDC implementation builds the same shapes
 * from the ID token. A field belongs here only when a provider other than
 * Clerk can fill it; Clerk-only surfaces (sign-in forms, passkeys, 2FA,
 * sessions) stay in `@/lib/auth/clerk`.
 */

import type { ComponentType, ReactNode } from 'react';
import type { StepUpLevel } from './oidc/step-up-error';

export type AuthProviderName = 'clerk' | 'oidc';

/**
 * A bearer token for WeldSuite's APIs. Clerk: the session JWT. OIDC: the
 * access token, refreshed when it has expired. Null when signed out.
 */
export type GetToken = () => Promise<string | null>;

export interface SignOutOptions {
  /** Where to land after signing out. */
  redirectUrl?: string;
}

export type SignOut = (options?: SignOutOptions) => Promise<void>;

interface AuthActions {
  getToken: GetToken;
  signOut: SignOut;
}

/** `useAuth()`: who is signed in, and into which workspace (organization). */
export type AuthState =
  | (AuthActions & {
      isLoaded: false;
      isSignedIn: undefined;
      userId: undefined;
      orgId: undefined;
      orgSlug: undefined;
    })
  | (AuthActions & {
      isLoaded: true;
      isSignedIn: false;
      userId: null;
      orgId: null;
      orgSlug: null;
    })
  | (AuthActions & {
      isLoaded: true;
      isSignedIn: true;
      userId: string;
      /** The active workspace's provider organization id; null before one is chosen. */
      orgId: string | null | undefined;
      orgSlug: string | null | undefined;
    });

export interface AuthEmailAddress {
  emailAddress: string;
}

/** The signed-in person. */
export interface AuthUser {
  id: string;
  firstName: string | null;
  lastName: string | null;
  fullName: string | null;
  username: string | null;
  imageUrl: string;
  primaryEmailAddress: AuthEmailAddress | null;
  emailAddresses: AuthEmailAddress[];
  /** Re-read the profile from the provider. */
  reload: () => Promise<unknown>;
}

export type UserState =
  | { isLoaded: false; isSignedIn: undefined; user: undefined }
  | { isLoaded: true; isSignedIn: false; user: null }
  | { isLoaded: true; isSignedIn: true; user: AuthUser };

/** A workspace as the identity provider knows it (Clerk organization, Zitadel organization). */
export interface AuthOrganization {
  id: string;
  name: string;
  slug: string | null;
  /**
   * The workspace's organization id when `id` is another id (OIDC in
   * membership mode, where `id` is `workspaces.id`): links the backend builds
   * name the workspace by it. Absent where `id` already is the organization.
   */
  organizationId?: string | null;
  imageUrl: string;
  /** Members as the provider counts them; 0 when the provider does not say. */
  membersCount: number;
  /** The provider's member cap; 0 = no cap. */
  maxAllowedMemberships: number;
  reload: () => Promise<unknown>;
}

export interface OrganizationState {
  isLoaded: boolean;
  organization: AuthOrganization | null | undefined;
}

export interface AuthMembership {
  organization: Pick<AuthOrganization, 'id' | 'name' | 'slug' | 'imageUrl' | 'organizationId'>;
}

export interface MembershipList {
  data: AuthMembership[] | undefined;
  isLoading: boolean;
  isFetching: boolean;
  hasNextPage: boolean;
  fetchNext: (() => void) | undefined;
  /** Re-read the list from the provider (after creating a workspace server-side). */
  revalidate?: () => Promise<unknown>;
}

export interface SetActiveParams {
  /** Provider organization id to make active; null leaves every workspace. */
  organization: string | null;
  /**
   * Where to continue when the provider switches workspace with a redirect
   * (OIDC): an in-app path. Default: this page, or the new workspace's home
   * when this page's URL names another workspace. Clerk switches in place
   * and ignores it.
   */
  returnTo?: string;
}

export type SetActive = (params: SetActiveParams) => Promise<void>;

export interface OrganizationListParams {
  userMemberships?: true | { infinite?: boolean; pageSize?: number };
}

export interface OrganizationListState {
  isLoaded: boolean;
  setActive: SetActive | undefined;
  userMemberships: MembershipList;
}

export interface GetAuthTokenOptions {
  /**
   * Wait (up to a few seconds) for the provider to finish loading before
   * answering. For callers that can run before the React tree has mounted,
   * such as route loaders.
   */
  waitForLoad?: boolean;
}

export interface RedirectToSignInOptions {
  intent?: 'sign-in' | 'sign-up';
  /** Where to land once signed in (a path on this origin). */
  returnTo?: string;
  /** The address to sign in with (OIDC `login_hint`): the provider fills it in. */
  loginHint?: string;
}

/** One identity provider behind the facade. Chosen once, before the first render. */
export interface AuthImplementation {
  provider: AuthProviderName;
  Provider: ComponentType<{ children: ReactNode }>;
  useAuth: () => AuthState;
  useUser: () => UserState;
  useOrganization: () => OrganizationState;
  useOrganizationList: (params?: OrganizationListParams) => OrganizationListState;
  /** The bearer token for code outside React (singleton API clients, loaders). */
  getToken: (options?: GetAuthTokenOptions) => Promise<string | null>;
  /**
   * Send the browser to the provider's own sign-in. Only providers without
   * WeldSuite-hosted sign-in pages implement it (OIDC); Clerk renders
   * `/auth/login` itself.
   */
  redirectToSignIn?: (options?: RedirectToSignInOptions) => Promise<void>;
  /**
   * Inside the desktop shell on OIDC: sign in through the system browser and
   * the shell's loopback listener (RFC 8252). Resolves once signed in, with
   * the page on its way to `returnTo`; rejects with `BrowserSignInError`.
   * Unset everywhere else.
   */
  signInWithBrowser?: (options?: RedirectToSignInOptions) => Promise<void>;
  /** Stop a `signInWithBrowser` still waiting for the browser. */
  cancelBrowserSignIn?: () => void;
  /** Finish a sign-in redirect on `/auth/sso-callback`; resolves to where to go next. */
  completeSignIn?: () => Promise<string>;
  /**
   * Have the signed-in person confirm their identity again at the provider
   * before a sensitive action (ADR SEC-022): a sign-in, or the second factor
   * too. Call it from a click. Resolves once the new tokens are stored;
   * rejects with `StepUpError`. OIDC only: on Clerk the bank-feed link keeps
   * Clerk's own dialog (`useReverification`).
   */
  stepUp?: (level: StepUpLevel) => Promise<void>;
  /** Where the person manages their account (password, MFA) when WeldSuite doesn't. */
  accountUrl?: string;
  /**
   * WeldID, WeldSuite's own provider (`auth.identityProvider: "weldid"`),
   * rather than a customer's own. Unset on Clerk and on other OIDC providers.
   */
  identityProvider?: 'weldid';
  /**
   * WeldSuite shows its own sign-in screens over this provider (OIDC with
   * `auth.signIn: "platform"`, ADR SEC-016) rather than sending people to
   * the provider's pages. Clerk has its own screens and leaves this unset.
   */
  platformSignIn?: boolean;
  /**
   * The active workspace id, read outside React (`lib/api/workspace-header.ts`,
   * `auth.workspaceSource: "header"` only, WeldID in membership mode): every
   * request to WeldSuite's own API origins is tagged `X-Weld-Workspace` with
   * it. Unset on Clerk and on `claim`-mode OIDC, which name the workspace in
   * the token instead.
   */
  getActiveOrgId?: () => string | null;
  /**
   * Which id names a workspace in `orgId`, the membership list and
   * `setActive`: the provider's organization id (Clerk, `claim`-mode OIDC;
   * the default), or `workspaces.id` (`workspace`: OIDC with
   * `auth.workspaceSource: "header"`, WeldID in membership mode, whose list
   * comes from WeldSuite's own directory). See `workspaceRefOf()`.
   */
  workspaceIds?: 'organization' | 'workspace';
}
