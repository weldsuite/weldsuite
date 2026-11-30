import { useMemo } from 'react';
import { useAuth } from '@/lib/auth';
import { Navigate } from '@tanstack/react-router';
import { ProviderInviteClient } from './provider-invite';

export default function InvitePage() {
  const { isSignedIn, orgId } = useAuth();

  // Read search params directly from the URL, regardless of TanStack
  // Router's search-param validation.
  const params = useMemo(() => new URLSearchParams(window.location.search), []);

  const orgIdParam = params.get('org_id') || params.get('orgId') || undefined;
  const invitationId = params.get('invitation_id') || params.get('invitationId') || params.get('id') || undefined;
  const email = params.get('email') || undefined;
  const orgName = params.get('org_name') || params.get('orgName') || params.get('organization') || undefined;
  // The identity provider's invitation (Zitadel): the account it made and the
  // code, put in the emailed link by the backend.
  const userId = params.get('userId') || undefined;
  const code = params.get('code') || undefined;

  // A signed-in member with nothing to accept goes to the dashboard. With an
  // invitation or a target workspace in the link they stay: the invite screen
  // shows the invitation and switches to that workspace.
  if (isSignedIn && orgId && !orgIdParam && !invitationId) {
    return <Navigate to="/" />;
  }

  return (
    <ProviderInviteClient
      userId={userId}
      code={code}
      orgId={orgIdParam}
      orgName={orgName}
      invitationId={invitationId}
      email={email}
      isAuthenticated={!!isSignedIn}
    />
  );
}
