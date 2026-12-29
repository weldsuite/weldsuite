/**
 * The `/config.json` contract (ADR SEC-012, P4 work package 4.F2): what a
 * WeldSuite deployment (EU, self-hosted) tells its clients about itself.
 * The Rust backend answers it (`config_json` in
 * `rust/bins/weldsuite/src/server.rs`).
 *
 * Shared by the platform (`apps/web/platform/lib/runtime-config.ts`, which
 * documents every field) and the WeldPass browser extension, so both read
 * the same document the same way. The native mobile apps read it too
 * (`ServerConfigLoader` in their core, on both platforms;
 * weldsuite-documentation/plans/mobile-server-choice.md). Every field is optional and unknown
 * fields are ignored, so the backend can grow it without a client release.
 * Zod 4.
 */

import { z } from 'zod';
import { runtimeAiConfigSchema } from './ai-settings';

/**
 * The API modules a WeldSuite backend can serve: the core platform and one
 * per `weld*` module. `/config.json` names the ones this backend serves in
 * `modules`; the platform and the mobile apps hide the apps of any other.
 * The backend serves every module from one origin, so an id says what is
 * served, never where.
 */
export const API_MODULE_IDS = [
  'core',
  'crm',
  'desk',
  'mail',
  'flow',
  'books',
  'commerce',
  'stash',
  'host',
  'calendar',
  'meet',
  'chat',
  'call',
  'connect',
  'agent',
  'data',
  'know',
  'hr',
  'social',
  'ads',
  'pass',
  'reach',
  'sheets',
  'sign',
  'docs',
  'panel',
  'board',
  'merge',
  'forms',
  'slides',
  'photos',
  'vpn',
  'bound',
] as const;

export type ApiModuleId = (typeof API_MODULE_IDS)[number];

export const runtimeAuthSchema = z.discriminatedUnion('provider', [
  z.object({
    provider: z.literal('oidc'),
    issuer: z.string().url(),
    /** The platform's public client. Null when the backend has no OIDC_WEB_CLIENT_ID. */
    clientId: z.string().min(1).nullish(),
    /**
     * The mobile apps' public native client (`OIDC_MOBILE_CLIENT_ID`). Null
     * or absent: the mobile apps can't sign in to this server.
     */
    mobileClientId: z.string().min(1).nullish(),
    /**
     * The desktop app's public native client (`OIDC_DESKTOP_CLIENT_ID`):
     * PKCE with a loopback redirect, `http://127.0.0.1/callback` on any port
     * (RFC 8252). The platform uses it inside the desktop shell, which signs
     * in through the system browser. Null or absent: the shell signs in with
     * `clientId` inside its own window, as before.
     */
    desktopClientId: z.string().min(1).nullish(),
    /**
     * The WeldPass browser extension's public client
     * (`OIDC_EXTENSION_CLIENT_ID`, ADR PASS-009): PKCE from the extension's
     * service worker, redirect `https://<extension id>.chromiumapp.org/`. Null
     * or absent: the extension can't sign in to this server.
     */
    extensionClientId: z.string().min(1).nullish(),
    audience: z.string().min(1).nullish(),
    orgClaim: z.string().min(1).nullish(),
    scopes: z.array(z.string().min(1)).optional(),
    /**
     * `null` means "add no such scope" (WeldID, which knows no audience or
     * organization scoping); absent means "use Zitadel's default template".
     * Consumers must tell the two apart (`lib/auth/oidc/session.ts`).
     */
    audienceScope: z.string().nullish(),
    organizationScope: z.string().nullish(),
    accountUrl: z.string().url().nullish(),
    /**
     * `weldid` when the provider is WeldID, WeldSuite's own (`IDENTITY_PROVIDER=weldid`,
     * ADR SEC-019): the account lives at WeldID, not with the customer's own
     * provider. Null, absent or a value this build doesn't know: some other
     * provider.
     */
    identityProvider: z.enum(['weldid']).nullish().catch(undefined),
    /**
     * Who shows the sign-in screens on the web (`OIDC_SIGN_IN`, ADR SEC-016):
     * `platform` = WeldSuite's own over the backend's `/api/sign-in`, absent or
     * `provider` = the provider's pages. A value this build doesn't know reads
     * as the provider's pages, never as a broken document.
     */
    signIn: z.enum(['provider', 'platform']).optional().catch(undefined),
    /**
     * Where the active workspace comes from (plan `weldid-auth-server.md`,
     * "WeldSuite side (main repo)"): `claim` (default; the Zitadel-style
     * org-scoped roles claim, ADR SEC-012) or `header` (WeldID in membership
     * mode: the token carries no workspace at all, so every API request
     * names it in `X-Weld-Workspace` (`workspaces.id`), and switching
     * workspace never re-authorizes). Absent or a value this build doesn't
     * know reads as `claim`, today's behaviour.
     */
    workspaceSource: z.enum(['claim', 'header']).optional().catch(undefined),
  }),
]);

/**
 * The install licence (ADR OPS-028): `community` = no licence file, no caps;
 * `valid`; `grace` = expired, everything still works for 30 days;
 * `expired` = the whole install is read-only. `daysLeft` is whole days until
 * `expiresAt` (valid) or `readOnlyAt` (grace) and absent otherwise. A state
 * this build doesn't know reads as `community` (no banner), never as a
 * rejected document.
 */
export const licenceStates = ['community', 'valid', 'grace', 'expired'] as const;
export type LicenceState = (typeof licenceStates)[number];

export const runtimeLicenceSchema = z.object({
  state: z.enum(licenceStates).catch('community'),
  expiresAt: z.string().optional().catch(undefined),
  readOnlyAt: z.string().optional().catch(undefined),
  daysLeft: z.number().int().optional().catch(undefined),
});

export const runtimeConfigSchema = z.object({
  backend: z.string().min(1).optional(),
  version: z.string().optional(),
  edition: z.string().min(1).optional(),
  modules: z.array(z.string().min(1)).optional(),
  unavailableFeatures: z.array(z.string().min(1)).optional(),
  apiBaseUrl: z.string().url().optional(),
  realtimeUrl: z.string().url().optional(),
  /**
   * The origin WeldDesk's helpdesk widget is served from when it isn't
   * the SDK's default (`https://widget.weldsuite.eu`): the widget's
   * install code passes it as the SDK's `api.baseUrl`. A bad value reads as
   * absent rather than rejecting the document.
   */
  helpdeskWidgetUrl: z.string().url().optional().catch(undefined),
  // Checked where they are used, so a bad value only stops joining a
  // meeting, never the whole document.
  videoProvider: z.string().min(1).optional(),
  videoUrl: z.string().min(1).optional(),
  auth: runtimeAuthSchema.optional(),
  /**
   * The AI the install runs (plan eu-ai-mistral): present only when a default
   * provider is configured. A block this build can't read counts as absent.
   */
  ai: runtimeAiConfigSchema.optional().catch(undefined),
  /**
   * The install's licence (self-hosted, ADR OPS-028). A block this build can't
   * read counts as absent, which behaves like `community`.
   */
  licence: runtimeLicenceSchema.optional().catch(undefined),
  env: z.record(z.string(), z.string()).optional(),
});

export type RuntimeConfig = z.infer<typeof runtimeConfigSchema>;
export type RuntimeLicenceConfig = NonNullable<RuntimeConfig['licence']>;
export type RuntimeAuthConfig = NonNullable<RuntimeConfig['auth']>;
export type RuntimeOidcAuthConfig = Extract<RuntimeAuthConfig, { provider: 'oidc' }>;

/** Where the document lives, relative to the deployment's origin. */
export const RUNTIME_CONFIG_PATH = '/config.json';

/** Parse a `/config.json` body. Null when it isn't a valid document. */
export function parseRuntimeConfig(body: unknown): RuntimeConfig | null {
  const parsed = runtimeConfigSchema.safeParse(body);
  return parsed.success ? parsed.data : null;
}
