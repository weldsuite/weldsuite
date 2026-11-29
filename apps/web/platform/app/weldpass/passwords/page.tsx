/**
 * WeldPass passwords — the team password manager's item list: every item the
 * caller can see, across all their vaults. Vaults themselves are managed on
 * the Vaults page, and each one opens to its own items there.
 *
 * This is the module's landing page (`/weldpass`). Members who can read
 * developer secrets but cannot use the password manager are sent to their
 * projects instead of an access-denied state.
 */

import { Navigate } from '@tanstack/react-router';
import { usePermissions } from '@weldsuite/permissions/react';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { PasswordsGate } from './components/passwords-gate';
import { PasswordsList } from './components/passwords-list';

export default function WeldPassPasswordsPage() {
  const { can, isLoading } = usePermissions();

  if (isLoading) return <PageLoader fullScreen={false} />;
  if (!can('passwords:use') && can('secrets:read')) {
    return <Navigate to="/weldpass/projects" replace />;
  }
  return (
    <PasswordsGate pageLabel="WeldPass passwords">
      <PasswordsList />
    </PasswordsGate>
  );
}
