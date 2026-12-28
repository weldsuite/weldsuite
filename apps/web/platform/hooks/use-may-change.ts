import { usePermissionsMaybe } from '@weldsuite/permissions/react';

/**
 * Whether to offer the controls that need `permission`. The server decides;
 * this only keeps a page from offering what it would refuse. True until the
 * permissions are known, so a page doesn't open read-only for a moment.
 */
export function useMayChange(permission: string): boolean {
  const permissions = usePermissionsMaybe();
  if (!permissions || permissions.isLoading) return true;
  return permissions.isOwner || permissions.can(permission);
}
