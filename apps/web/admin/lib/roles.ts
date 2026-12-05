// Client-safe admin role constants. Kept free of `server-only` and any
// database imports so both client components and server code can use them.
// Mirrors the `admin_role` enum + `AdminRole` type in @weldsuite/db/schema/master.

import { adminCopy } from './i18n';

export type AdminRole = 'superadmin' | 'admin' | 'viewer';

export const ADMIN_ROLES: readonly AdminRole[] = ['superadmin', 'admin', 'viewer'];

/** Role names in the console's language. */
export function roleLabels(): Record<AdminRole, string> {
  return adminCopy().shell.roles;
}

/** What each role may do, in the console's language. */
export function roleDescriptions(): Record<AdminRole, string> {
  return adminCopy().shell.roleDescriptions;
}
