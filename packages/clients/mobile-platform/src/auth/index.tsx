/**
 * `@weldsuite/mobile-platform/auth`: the mobile auth facade (ADR SEC-012,
 * work package 4.F4). The apps import sign-in state from here, never from
 * an identity SDK (the ESLint rule in each app forbids it). Sign-in is OIDC on
 * EU and self-hosted servers (WeldID or the server's own provider): `oidc/`,
 * PKCE in the system browser sheet.
 *
 * Same API as the platform's `lib/auth`:
 * `<AuthProvider>`, `useAuth()`, `useUser()`, `useOrganization()`,
 * `useOrganizationList()`, `getAuthToken()`, plus `<AuthLoaded>` /
 * `<AuthLoading>` and `useHostedSignIn()`.
 */

import type { ReactNode } from 'react';
import { getAuthImplementation } from './active';
import type {
  AuthState,
  HostedSignInOptions,
  HostedSignInResult,
  OrganizationListParams,
  OrganizationListState,
  OrganizationState,
  UserState,
} from './types';

export type * from './types';
export { setAuthImplementation, signOutActive } from './active';
export { OidcSignInError } from './oidc/session';

/** Mounts the active provider. Render it under `<ServerRuntimeGate>`. */
export function AuthProvider({ children }: Readonly<{ children: ReactNode }>) {
  const { Provider } = getAuthImplementation();
  return <Provider>{children}</Provider>;
}

export function useAuth(): AuthState {
  return getAuthImplementation().useAuth();
}

export function useUser(): UserState {
  return getAuthImplementation().useUser();
}

export function useOrganization(): OrganizationState {
  return getAuthImplementation().useOrganization();
}

export function useOrganizationList(params?: OrganizationListParams): OrganizationListState {
  return getAuthImplementation().useOrganizationList(params);
}

/** The bearer token outside React (API clients). Inside components use `useAuth().getToken`. */
export function getAuthToken(): Promise<string | null> {
  return getAuthImplementation().getToken();
}

/** Renders `children` only once the provider has loaded . */
export function AuthLoaded({ children }: Readonly<{ children: ReactNode }>) {
  const { isLoaded } = useAuth();
  return isLoaded ? <>{children}</> : null;
}

/** Renders `children` only while the provider loads . */
export function AuthLoading({ children }: Readonly<{ children: ReactNode }>) {
  const { isLoaded } = useAuth();
  return isLoaded ? null : <>{children}</>;
}

export interface HostedSignIn {
  signIn: (options?: HostedSignInOptions) => Promise<HostedSignInResult>;
  /** Where the person manages their account (password, MFA, deletion). */
  accountUrl: string | undefined;
}

/** Sign-in on the provider's own pages. */
export function useHostedSignIn(): HostedSignIn {
  const implementation = getAuthImplementation();
  return { signIn: implementation.signIn, accountUrl: implementation.accountUrl };
}

/**
 * The active workspace id outside React, for an app's own API client to tag
 * its requests with (`X-Weld-Workspace`). Null unless OIDC runs
 * with `workspaceSource: "header"` (WeldID in membership mode).
 */
export function getActiveWorkspaceId(): string | null {
  return getAuthImplementation().getActiveOrgId?.() ?? null;
}

/**
 * Hook form of `getActiveWorkspaceId()`: the workspace to name on requests
 * and sockets (`X-Weld-Workspace`, the realtime `?workspace=`), only in OIDC
 * header mode (WeldID); null otherwise, when the token names it.
 */
export function useWorkspaceForRequests(): string | null {
  const implementation = getAuthImplementation();
  const { orgId } = implementation.useAuth();
  return implementation.workspaceIds === 'workspace' ? (orgId ?? null) : null;
}

/**
 * The id the facade knows a workspace by, from a server answer that names it
 * both ways (creating a workspace answers its organization id and
 * `workspaces.id`). Hand this to `setActive`, never the organization id as
 * such: in membership mode (WeldID) the membership list, `orgId` and
 * `X-Weld-Workspace` use `workspaces.id`, which an organization id doesn't
 * match. Null when the answer lacks the id the provider needs. Mirrors the
 * platform's `workspaceRefOf` (`lib/auth`).
 */
export function workspaceRefOf(ids: { organizationId?: string | null; workspaceId?: string | null }): string | null {
  const { organizationId, workspaceId } = ids;
  const ref = getAuthImplementation().workspaceIds === 'workspace' ? workspaceId || organizationId : organizationId;
  return ref || null;
}
