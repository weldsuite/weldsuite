/**
 * Which WeldSuite deployment a mobile app talks to, and everything the app
 * reads from that choice (weldsuite-documentation/plans/mobile-server-choice.md, ADR MOB-006).
 *
 * - **eu**: the EU edition, at the origin this build names in
 *   `EXPO_PUBLIC_EU_SERVER_URL`. Described by its `/config.json`.
 * - **self-hosted**: an address the person types. Described by its
 *   `/config.json`, like EU.
 *
 * WeldSuite Global (Cloudflare Workers and Clerk) is retired (ADR OPS-025);
 * a device that saved it starts on the app's default server instead.
 */

import type { ApiModuleId, RuntimeConfig } from '@weldsuite/app-api-client/schemas/runtime-config';

export type ServerKind = 'eu' | 'self-hosted';

/** What the person picked; saved on the device. */
export interface ServerChoice {
  kind: ServerKind;
  /** The server's origin (`https://host[:port]`). EU's comes from the build, so a saved choice may omit it. */
  origin?: string;
}

/**
 * What the build bakes in. The app passes its own `process.env.EXPO_PUBLIC_*`
 * reads (Expo inlines them only in the app's own code).
 */
export interface MobileBuildEnv {
  /** `EXPO_PUBLIC_EU_SERVER_URL`: the EU edition's origin; unset hides EU. */
  euServerUrl?: string;
  /** `EXPO_PUBLIC_SERVER_PICKER`: `on` shows the server picker. Off by default. */
  serverPicker?: string;
}

/** Who the app is, for the checks a server must pass. */
export interface MobileAppIdentity {
  /** App code and URL scheme: `weldmail`. */
  code: string;
  /** Display name: `WeldMail`. */
  name: string;
  /** URL scheme for sign-in redirects, when it differs from `code`. */
  scheme?: string;
  /** API modules the app can't work without, besides core. */
  requiredModules: readonly ApiModuleId[];
  /**
   * The servers this app runs against; both when absent. An app without
   * `self-hosted` stays on the EU server its build names
   * (`EXPO_PUBLIC_EU_SERVER_URL`).
   */
  servers?: readonly ServerKind[];
  /**
   * Further server requirements (true = this server can run the app), such
   * as WeldMeet needing the RealtimeKit video provider.
   */
  supportsServer?: (config: RuntimeConfig) => boolean;
}

export interface OidcMobileAuth {
  provider: 'oidc';
  issuer: string;
  /** The native client (`OIDC_MOBILE_CLIENT_ID`). */
  clientId: string;
  audience?: string | null;
  orgClaim?: string | null;
  scopes?: string[];
  /** `null` = no such scope (WeldID); absent = Zitadel's default template. */
  audienceScope?: string | null;
  organizationScope?: string | null;
  accountUrl?: string | null;
  /**
   * Where the active workspace comes from (plan `weldid-auth-server.md`):
   * `claim` (default; Zitadel's org-scoped roles claim) or `header` (WeldID
   * in membership mode: one token for every workspace, switching needs no
   * re-authorization, and every API request names the active workspace in
   * `X-Weld-Workspace` instead).
   */
  workspaceSource?: 'claim' | 'header';
}

export type MobileAuthConfig = OidcMobileAuth;

export type MobileEdition = 'eu' | 'self-hosted';

/** Everything the app reads about its server. Fixed for the JS lifetime. */
export interface MobileRuntime {
  app: MobileAppIdentity;
  server: ServerChoice;
  edition: MobileEdition;
  /** The API origin, which serves every path of every module. */
  apiOrigin: string;
  /**
   * Realtime base URL, without `/ws`: clients append `/ws` (or
   * `/ws/personal`, `/ws/conversation/:id`) as they always have.
   */
  realtimeUrl: string;
  /** The web app, for links that open it. */
  platformUrl: string;
  auth: MobileAuthConfig;
  /** Modules the server serves (`ApiModuleId`s); `all` when its `/config.json` lists none. */
  modules: ReadonlySet<string> | 'all';
  /** Features the server lacks (`EditionFeature` names); */
  unavailableFeatures: ReadonlySet<string>;
  /** Public settings from `/config.json` `env`, by their `VITE_*` name. */
  env: Readonly<Record<string, string>>;
  videoProvider: string | null;
  videoUrl: string | null;
  /** Backend version from `/config.json`; when it names one. */
  version: string | null;
  /**
   * Push notifications: on EU, which sends through WeldSuite's Expo account
   * (with the message content, decided 2026-11-19, ADR MOB-006). Off on a
   * self-hosted server, which can't send through that account until the push
   * relay exists.
   */
  pushEnabled: boolean;
  /** This build shows the server picker. */
  serverPickerEnabled: boolean;
  /** The EU origin this build knows, or null. */
  euOrigin: string | null;
}

/** Why a server can't be used by this app. */
export type ServerProblem =
  /** No answer, or not a WeldSuite server. */
  | 'unreachable'
  /** Answers, but `/config.json` isn't a Kubernetes WeldSuite document. */
  | 'not-weldsuite'
  /** No way for the app to sign in (no `auth`, no mobile client). */
  | 'no-mobile-sign-in'
  /** The server doesn't run this app's module (or its video provider). */
  | 'app-unavailable';
