
import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { useAuth, useOrganizationList } from '@/lib/auth';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { workspacePath } from '@/lib/workspace-url';
import { getTranslations } from '@/lib/i18n';

interface Workspace {
  id: string;
  clerkOrgId?: string;
  /** `workspaces.id` (`ws_…`), the master DB's id for it. */
  workspaceId?: string;
  name: string;
  slug: string;
  description?: string | null;
  role?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

/**
 * Row shape returned by app-api `GET /api/workspaces`. Note `id` is the CLERK
 * ORG id (the identifier clients switch on); the internal master-DB id is
 * `workspaceId`.
 */
interface WorkspaceSummary {
  id: string;
  workspaceId: string;
  name: string;
  slug: string;
  imageUrl: string | null;
  role: string;
}

interface WorkspaceContextType {
  currentWorkspace: Workspace | null;
  workspaces: Workspace[];
  loading: boolean;
  error: string | null;
  switchWorkspace: (workspaceId: string) => Promise<void>;
  createWorkspace: (data: Partial<Workspace>) => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextType | undefined>(undefined);

/**
 * Map an app-api workspace summary onto the context's Workspace shape.
 *
 * `id` is deliberately the Clerk org id, not the internal `workspaceId`:
 * `useWorkspaceId()` feeds call sites that fall back to Clerk's `orgId`
 * (e.g. weldmeet's `useWorkspaceId() || orgId`), so the two must be the same
 * kind of identifier.
 */
function toWorkspace(summary: WorkspaceSummary): Workspace {
  return {
    id: summary.id,
    clerkOrgId: summary.id,
    workspaceId: summary.workspaceId,
    name: summary.name,
    slug: summary.slug,
    role: summary.role,
  };
}

export function WorkspaceProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const [currentWorkspace, setCurrentWorkspace] = useState<Workspace | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { isLoaded, isSignedIn, orgId } = useAuth();
  const orgList = useOrganizationList({ userMemberships: true });
  const { getClient } = useAppApiClient();

  // Fetch workspaces
  const fetchWorkspaces = useCallback(async () => {
    try {
      setLoading(true);
      const client = await getClient();
      // app-api GET /api/workspaces — the user's active memberships, read from
      // the master DB. There is no "current workspace" endpoint: Clerk's active
      // organization IS the current workspace, so resolve it from the list.
      const result = await client.get<{ data: WorkspaceSummary[] }>('/workspaces');
      const workspacesList = (result?.data ?? []).map(toWorkspace);

      setWorkspaces(workspacesList);

      const currentWs =
        (orgId ? workspacesList.find((w) => w.clerkOrgId === orgId) : undefined) ??
        workspacesList[0] ??
        null;

      if (currentWs) {
        setCurrentWorkspace(currentWs);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : getTranslations('platformShell').workspace.loadFailed);
    } finally {
      setLoading(false);
    }
  }, [getClient, orgId]);

  // Switch workspace
  const switchWorkspace = useCallback(async (workspaceId: string) => {
    try {
      // Find the workspace from the list (support both internal ID and Clerk org ID)
      const workspace = workspaces.find(w => w.id === workspaceId || w.clerkOrgId === workspaceId);
      const targetOrgId = workspace?.clerkOrgId ?? workspaceId;

      if (!orgList?.setActive) {
        setError(getTranslations('platformShell').workspace.notFound);
        return;
      }

      // Clerk's active organization is the single source of truth for which
      // workspace is current — every app-api request resolves its tenant from
      // the org claim on the JWT, so there is no server-side cookie to set.
      await orgList.setActive({ organization: targetOrgId });
      if (workspace) setCurrentWorkspace(workspace);

      // Nothing to clear: the persisted query cache is kept per workspace
      // (FE-014), and this page stops writing once the org has changed.
      // Full page load of the new workspace's URL (FE-013): the URL names it,
      // so even a session that comes back with the old org lands in this one.
      window.location.href = workspacePath(workspace?.slug || targetOrgId, '/');
    } catch (err) {
      setError(err instanceof Error ? err.message : getTranslations('platformShell').workspace.switchFailed);
    }
  }, [workspaces, orgList]);

  // Create workspace
  const createWorkspace = useCallback(async (data: Partial<Workspace>) => {
    if (!data.name) {
      setError(getTranslations('platformShell').workspace.nameRequired);
      throw new Error('Workspace name is required');
    }

    try {
      const client = await getClient();
      // app-api POST /api/onboarding/create-workspace provisions the Clerk org,
      // the master workspace row and the tenant database in one call. It derives
      // the slug server-side and takes no description, so those fields on
      // `data` are ignored here.
      const result = await client.post<{
        data: { organizationId: string; workspaceId: string; ready: boolean };
      }>('/onboarding/create-workspace', { name: data.name });

      const created = result?.data;
      if (created) {
        const workspace: Workspace = {
          id: created.organizationId,
          clerkOrgId: created.organizationId,
          name: data.name,
          slug: data.slug ?? '',
        };
        setWorkspaces(prev => [...prev, workspace]);
        setCurrentWorkspace(workspace);
      }
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to create workspace';
      setError(errorMessage);
      throw err;
    }
  }, [getClient]);

  // Initial load - only fetch when Clerk is loaded and user is signed in
  useEffect(() => {
    if (!isLoaded || !isSignedIn) {
      setLoading(false);
      return;
    }
    void fetchWorkspaces();
  }, [isLoaded, isSignedIn, fetchWorkspaces]);

  const value = useMemo(() => ({
    currentWorkspace,
    workspaces,
    loading,
    error,
    switchWorkspace,
    createWorkspace,
    refreshWorkspaces: fetchWorkspaces,
  }), [currentWorkspace, workspaces, loading, error, switchWorkspace, createWorkspace, fetchWorkspaces]);

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (context === undefined) {
    throw new Error('useWorkspace must be used within a WorkspaceProvider');
  }
  return context;
}

// Helper hook to get current workspace ID for API calls
export function useWorkspaceId() {
  const { currentWorkspace } = useWorkspace();
  return currentWorkspace?.id || null;
}
