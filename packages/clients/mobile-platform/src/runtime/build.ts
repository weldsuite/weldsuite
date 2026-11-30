/**
 * From the server choice (plus the build's values or the server's
 * `/config.json`) to the `MobileRuntime` the app reads. Pure.
 */

import type { RuntimeConfig } from '@weldsuite/app-api-client/schemas/runtime-config';
import { trimTrailing } from '../text';
import { normaliseServerAddress } from './address';
import type {
  MobileAppIdentity,
  MobileAuthConfig,
  MobileBuildEnv,
  MobileRuntime,
  ServerChoice,
  ServerKind,
} from './types';

const DEFAULT_SERVERS: readonly ServerKind[] = ['eu', 'self-hosted'];

function trimSlash(value: string): string {
  return trimTrailing(value, '/');
}

/** The Rust backend names the socket itself (`wss://host/ws`); the apps append `/ws`. */
function realtimeBase(url: string): string {
  return trimSlash(url).replace(/\/ws$/, '');
}

export function isServerPickerEnabled(build: MobileBuildEnv): boolean {
  return build.serverPicker?.trim().toLowerCase() === 'on';
}

/** Whether the app runs against this kind of server (`MobileAppIdentity.servers`; default EU and self-hosted). */
export function offersServer(app: Pick<MobileAppIdentity, 'servers'>, kind: ServerKind): boolean {
  return (app.servers ?? DEFAULT_SERVERS).includes(kind);
}

/** The EU origin this build knows, normalised; null when unset or invalid. */
export function euOriginOf(build: MobileBuildEnv): string | null {
  if (!build.euServerUrl) return null;
  const result = normaliseServerAddress(build.euServerUrl, { allowInsecure: true });
  return result.ok ? result.origin : null;
}

function authFrom(config: RuntimeConfig): MobileAuthConfig {
  const auth = config.auth;
  if (auth?.provider === 'oidc' && auth.mobileClientId) {
    return {
      provider: 'oidc',
      issuer: auth.issuer,
      clientId: auth.mobileClientId,
      audience: auth.audience ?? null,
      orgClaim: auth.orgClaim ?? null,
      scopes: auth.scopes,
      audienceScope: auth.audienceScope,
      organizationScope: auth.organizationScope,
      accountUrl: auth.accountUrl,
      workspaceSource: auth.workspaceSource,
    };
  }
  // assessServerConfig refuses such a server before it gets here.
  throw new Error('This server has no sign-in for the mobile apps');
}

/**
 * EU or self-hosted: one origin serves every module (the Rust backend), so
 * every API path goes to `apiBaseUrl` (default: the server's origin).
 */
export function buildServerRuntime(
  app: MobileAppIdentity,
  build: MobileBuildEnv,
  choice: ServerChoice & { origin: string },
  config: RuntimeConfig,
): MobileRuntime {
  const apiOrigin = trimSlash(config.apiBaseUrl ?? choice.origin);
  return {
    app,
    server: { kind: choice.kind, origin: choice.origin },
    edition: choice.kind === 'eu' ? 'eu' : 'self-hosted',
    apiOrigin,
    // Without one in /config.json, the server's own origin (it serves /ws).
    realtimeUrl: realtimeBase(config.realtimeUrl ?? apiOrigin.replace(/^http/, 'ws')),
    platformUrl: trimSlash(config.env?.VITE_PLATFORM_URL ?? choice.origin),
    auth: authFrom(config),
    modules: config.modules ? new Set(config.modules) : 'all',
    unavailableFeatures: new Set(config.unavailableFeatures ?? []),
    env: { ...config.env },
    videoProvider: config.videoProvider ?? null,
    videoUrl: config.videoUrl ?? null,
    version: config.version ?? null,
    // EU sends through WeldSuite's Expo account; a self-hosted server can't
    // (no push relay yet).
    pushEnabled: choice.kind === 'eu',
    serverPickerEnabled: isServerPickerEnabled(build),
    euOrigin: euOriginOf(build),
  };
}
