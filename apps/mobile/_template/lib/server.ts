/**
 * Who this app is and what its build bakes in, for the server choice
 * (weldsuite-documentation/plans/mobile-server-choice.md, ADR MOB-006).
 *
 * The app runs on WeldSuite EU, at the server its build names, and signs in
 * through that server's identity provider (WeldID). With the picker on,
 * "Change server" offers a self-hosted server instead. WeldSuite Global is
 * retired (ADR OPS-025).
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
  code: '{{APP_CODE}}',
  name: '{{APP_NAME}}',
  // API modules the app can't work without on a server, besides core
  // (`ApiModuleId`s from `@weldsuite/app-api-client/schemas/runtime-config`, e.g. 'crm').
  requiredModules: [],
  servers: ['eu', 'self-hosted'],
};

export const BUILD: MobileBuildEnv = {
  euServerUrl: process.env.EXPO_PUBLIC_EU_SERVER_URL,
  serverPicker: process.env.EXPO_PUBLIC_SERVER_PICKER,
};
