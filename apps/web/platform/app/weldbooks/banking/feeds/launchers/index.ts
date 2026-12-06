import { launchRedirect } from './redirect';
import type { Launcher, LauncherKind } from './types';

const LAUNCHERS: Record<LauncherKind, Launcher> = {
  redirect: launchRedirect,
};

/** The launcher for a link session's `kind`. */
export function launcherFor(kind: LauncherKind): Launcher {
  return LAUNCHERS[kind];
}

export { BankFeedLaunchError } from './types';
export type { LaunchContext, LaunchResult, Launcher, LauncherKind } from './types';
export { clearPendingLink, readPendingLink, safeReturnPath, savePendingLink } from './pending-link';
export type { PendingLink } from './pending-link';
