/**
 * Who this app is and what its build bakes in, for the server choice
 * (weldsuite-documentation/plans/mobile-server-choice.md, ADR MOB-006).
 *
 * WeldSocial no longer runs on WeldSuite cloud (Global is retired, ADR
 * OPS-025, MOB-007): it starts on the WeldSuite EU server its build names,
 * signs in through that server's identity provider (WeldID). With the picker on, "Change server" offers a self-hosted server
 * instead.
 *
 * `<ServerRuntimeGate app={APP} build={BUILD}>` in `app/_layout.tsx` boots the
 * runtime from these; everything else reads `getMobileRuntime()` (inside a
 * function or component, never at module level).
 *
 * The `process.env.EXPO_PUBLIC_*` reads must stay here, written out in full:
 * Expo only inlines them in the app's own code.
 */

import type { MobileAppIdentity, MobileBuildEnv } from '@weldsuite/mobile-platform/runtime';

export const APP: MobileAppIdentity = {
  code: 'weldsocial',
  name: 'WeldSocial',
  // A server must run these API modules for the app to work there.
  requiredModules: ['social'],
  servers: ['eu', 'self-hosted'],
};

// The API, realtime, web and video hosts come from the server's /config.json.
export const BUILD: MobileBuildEnv = {
  euServerUrl: process.env.EXPO_PUBLIC_EU_SERVER_URL,
  serverPicker: process.env.EXPO_PUBLIC_SERVER_PICKER,
};
