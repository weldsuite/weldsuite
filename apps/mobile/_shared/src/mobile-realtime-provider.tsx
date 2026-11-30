import React from 'react';
import { RealtimeProvider as BaseProvider } from '@weldsuite/realtime/react';
import { useAuthSession } from '@weldsuite/mobile-ui/contexts/AuthContext';
import { useWorkspaceForRequests } from '@weldsuite/mobile-platform/auth';
import { realtimeUrl } from '@weldsuite/mobile-platform/api';

/**
 * Simple session-token RealtimeProvider for Expo shells, on the server the
 * app runs against (`getMobileRuntime().realtimeUrl`). On WeldID (membership
 * mode) the token names no workspace, so the socket names the active one
 * (`?workspace=`); a workspace switch reconnects.
 * Mail/Chat keep their richer cursor + foreground reconnect variants.
 */
export function MobileRealtimeProvider({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const { getToken } = useAuthSession();
  const workspace = useWorkspaceForRequests();

  return (
    <BaseProvider
      url={`${realtimeUrl()}/ws`}
      getToken={async () => (await getToken()) || ''}
      workspace={workspace}
    >
      {children}
    </BaseProvider>
  );
}
