import { useEffect } from 'react';
import { useWorkspace } from '@/contexts/workspace-context';
import { useUser } from '@/lib/auth';
import { forgetWeldPanelPerson, identifyWeldPanel, setWeldPanelWorkspace } from '@/lib/weldpanel';

/**
 * Tells WeldPanel who is using the platform (`lib/weldpanel`): the signed-in
 * person and their workspace, or that nobody is signed in. Does nothing on a
 * deployment that names no WeldPanel project.
 */
export function WeldPanelIdentifier() {
  const { isLoaded, isSignedIn, user } = useUser();
  const { currentWorkspace } = useWorkspace();
  const userId = user?.id;
  const email = user?.primaryEmailAddress?.emailAddress ?? null;
  const name = user ? [user.firstName, user.lastName].filter(Boolean).join(' ') || user.fullName : null;

  useEffect(() => {
    if (!isLoaded) return;
    if (isSignedIn && userId) identifyWeldPanel({ userId, email, name });
    else forgetWeldPanelPerson();
  }, [isLoaded, isSignedIn, userId, email, name]);

  const workspaceId = currentWorkspace?.workspaceId;
  const workspaceName = currentWorkspace?.name;
  useEffect(() => {
    if (isSignedIn && workspaceId) setWeldPanelWorkspace({ id: workspaceId, name: workspaceName });
  }, [isSignedIn, workspaceId, workspaceName]);

  return null;
}
