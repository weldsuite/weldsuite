/**
 * Workspace / team / app-store settings hooks.
 *
 * Everything here targets app-api. The obsolete api-worker client hook is
 * fully gone from this file as of W5b — every surface below is on app-api.
 *
 * Migrated to app-api (W5b, settings area):
 *   - /settings/workspace              → GET|PUT /api/workspace-settings
 *   - /settings/api-keys               → /api/api-keys (personal, self-scoped)
 *   - /settings/workspace-api-keys     → /api/workspace-api-keys
 *   - /settings/members/:id            → PATCH /api/team-members/:id
 *   - /settings/members/:id/permissions → GET /api/team-members/:id/permissions
 *   - /settings/members/:id/apps       → GET /api/team-members/:id/apps
 *   - /settings/members/:id/apps/toggle → POST /api/team-members/:id/apps/toggle
 *   - /settings/available-apps         → GET /api/app-catalog?codes=canonical
 *
 * Deleted rather than ported (dead code — grep-proven zero importers, and the
 * unexported ones are unreachable through hooks/queries/index.ts's `export *`):
 *   - useGenerateUploadUrl / useConfirmUpload / useGetFileUrl / useDeleteFile
 *     — pointed at /settings/storage/*, which NEVER existed in api-worker
 *       (404 today; the only real upload surface is app-api /api/storage's
 *       generate-upload-url + confirm-upload, which nothing here used).
 *   - useUpdateMemberApps — bulk app replace; no call site.
 *
 * NOTE on envelopes: app-api answers `{ data }` with no `success` flag, but
 * several consumers of these hooks (components/settings/api-keys-section.tsx,
 * components/team-member-details-panel.tsx) branch on `result.success`. Those
 * components are outside this task's file ownership, so the hooks below
 * synthesize `success: true` on the way out — the client throws on non-2xx, so
 * reaching the return statement IS the success signal.
 */

import { SHELL_QUERY_STALE_TIME_MS } from '@/lib/query-client';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { collectWorkspaceMemberPages } from './workspace-member-pages';
import type { WorkspaceApiKey } from '@/components/settings/api-keys-section';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { customFieldKeys } from '@/hooks/use-custom-fields';
import { installedAppsKeys } from '@/hooks/use-installed-apps';
import { teamKeys } from '@/hooks/queries/use-team-queries';
import { asText } from '@weldsuite/text';
import { isAppOffered, offeredModules } from '@/lib/edition';
import { letterAvatarUrl } from '@/lib/letter-avatar';
import { getAppName } from '@/lib/apps/app-registry';
import { appStoreListing } from '@weldsuite/permissions/app-store';
import { fetchInvitationPreview } from '@/lib/api/invitation-preview';
import type { AcceptedInvitation } from '@weldsuite/app-api-client/schemas/invitations';

// =============================================================================
// Query Keys
// =============================================================================

const settingsKeys = {
  all: ['settings'] as const,
  workspace: () => [...settingsKeys.all, 'workspace'] as const,
  /** Without filters: the key every member list starts with, to refetch them all (a trailing `undefined` would match none). */
  members: (filters?: Record<string, unknown>) =>
    (filters ? [...settingsKeys.all, 'members', filters] : [...settingsKeys.all, 'members']) as readonly unknown[],
  apiKeys: () => [...settingsKeys.all, 'api-keys'] as const,
  workspaceApiKeys: () => [...settingsKeys.all, 'workspace-api-keys'] as const,
  myApps: () => [...settingsKeys.all, 'my-apps'] as const,
  memberApps: (memberId: string) => [...settingsKeys.all, 'member-apps', memberId] as const,
  memberPermissions: (memberId: string) => [...settingsKeys.all, 'member-permissions', memberId] as const,
  integrations: () => [...settingsKeys.all, 'integrations'] as const,
  customFields: (entityType?: string) =>
    (entityType
      ? [...settingsKeys.all, 'custom-fields', entityType]
      : [...settingsKeys.all, 'custom-fields']) as readonly unknown[],
  customFieldsAll: () => [...settingsKeys.all, 'custom-fields-all'] as const,
  customField: (id: string) => [...settingsKeys.all, 'custom-field', id] as const,
  telephonyPricing: () => [...settingsKeys.all, 'telephony-pricing'] as const,
  telephonyServiceRates: () => [...settingsKeys.all, 'telephony-service-rates'] as const,
  invitation: (token: string) => [...settingsKeys.all, 'invitation', token] as const,
  invitationPreview: (token: string) => [...settingsKeys.all, 'invitation-preview', token] as const,
  roles: () => [...settingsKeys.all, 'roles'] as const,
};

// =============================================================================
// Helper to build query string
// =============================================================================

function buildQueryString(params: Record<string, unknown>): string {
  const queryParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      queryParams.set(key, asText(value));
    }
  }
  const query = queryParams.toString();
  return query ? `?${query}` : '';
}

// =============================================================================
// Queries
// =============================================================================

/**
 * The `workspace_settings` business blob (legal name, address, timezone, …) —
 * app-api `GET /api/workspace-settings` (was api-worker `GET
 * /settings/workspace`). Same singleton row, same `general:read` gate.
 *
 * `data` is `null` when the workspace has never saved its settings; callers
 * fall back to their own defaults.
 */
export function useWorkspaceSettings() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.workspace(),
    staleTime: SHELL_QUERY_STALE_TIME_MS,
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: { language?: string; country?: string | null; currency?: string | null; timezone?: string | null } | null }>(
        '/workspace-settings',
      );
    },
  });
}

/**
 * Workspace member directory — app-api `GET /api/team-members`.
 *
 * The legacy /settings/members used offset paging (`page`/`pageSize`); app-api
 * is cursor-based, so `page` is accepted for signature compatibility and
 * ignored — every current caller reads page 1 only. `pageSize` maps to `limit`
 * (server caps it at 100). `memberType=all` preserves the legacy behaviour of
 * listing external guests alongside employees.
 *
 * Fields are visibility-projected server-side: admins see the full row, other
 * members see id/userId/name/picture/role/status/memberType (plus their own
 * email). The legacy route was `team:read`-gated, so non-admins previously got
 * a 403 and an empty list.
 */
/** `GET /team-members` row, as `useWorkspaceMembers` consumers read it. */
export interface WorkspaceMember {
  id?: string;
  userId: string;
  name?: string | null;
  email?: string | null;
  picture?: string | null;
  /** The picture shown while `picture` is empty (`lib/letter-avatar.ts`); the whole directory has it. */
  letterAvatar?: string;
  role?: string;
  status?: string;
  memberType?: string;
}

/**
 * Members with the letter avatar of each who has no picture. Someone invited has
 * no account yet: theirs takes its colour from the invitation's placeholder id,
 * until they join and get their account's own.
 */
function withLetterAvatars(members: WorkspaceMember[]): Promise<WorkspaceMember[]> {
  return Promise.all(
    members.map(async (member) => {
      if (member.picture || !member.userId) return member;
      const letterAvatar = await letterAvatarUrl(member.userId, member.name, member.email).catch(() => undefined);
      return letterAvatar ? { ...member, letterAvatar } : member;
    }),
  );
}

export function useWorkspaceMembers(page?: number, pageSize?: number, enabled = true) {
  const filters = { page, pageSize };
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.members(filters),
    enabled,
    queryFn: async () => {
      const client = await getClient();
      const query = buildQueryString({
        limit: pageSize !== undefined ? Math.min(pageSize, 100) : undefined,
        memberType: 'all',
      });
      return client.get<{
        data: WorkspaceMember[];
        pagination: {
          totalCount: number;
          hasMore: boolean;
          cursor: string | null;
        };
      }>(`/team-members${query}`);
    },
  });
}

/**
 * Every workspace member, following cursor pages. `useWorkspaceMembers` reads
 * one page (the server caps that at 100). Assignee pickers that claim the
 * whole directory use this instead.
 */
export function useWorkspaceMemberDirectory(enabled = true, options?: { staleTime?: number }) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.members({ directory: 'all', memberType: 'all' }),
    enabled,
    staleTime: options?.staleTime,
    queryFn: async () => {
      const client = await getClient();
      const data = await collectWorkspaceMemberPages<WorkspaceMember>(async (cursor) => {
        const query = buildQueryString({
          limit: 100,
          memberType: 'all',
          cursor: cursor ?? undefined,
        });
        return client.get<{
          data: WorkspaceMember[];
          pagination: {
            totalCount: number;
            hasMore: boolean;
            cursor: string | null;
          };
        }>(`/team-members${query}`);
      });
      return { data: await withLetterAvatars(data) };
    },
  });
}
/**
 * Server-side search over workspace members (name or email). Unlike
 * `useWorkspaceMembers(1, 50)` it is not capped to the first page, so every
 * member is findable. Disabled while `search` is empty.
 */
export function useWorkspaceMemberSearch(search: string, limit = 20) {
  const { getClient } = useAppApiClient();
  const term = search.trim();
  return useQuery({
    queryKey: settingsKeys.members({ search: term, limit }),
    queryFn: async () => {
      const client = await getClient();
      const query = buildQueryString({ search: term, limit, memberType: 'all' });
      return client.get<{ data: WorkspaceMember[] }>(`/team-members${query}`);
    },
    enabled: term.length > 0,
  });
}
/**
 * Workspace-wide API keys — app-api `GET /api/workspace-api-keys` (was
 * api-worker `GET /settings/workspace-api-keys`).
 *
 * A different table from the personal `api_keys` above: these are shared
 * credentials any admin can see and revoke. `apikeys:read` gated.
 */
export function useWorkspaceApiKeys() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.workspaceApiKeys(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: unknown[] }>('/workspace-api-keys');
    },
  });
}
/**
 * List all roles in the workspace (system + custom). Used by the team-member
 * panel role select so admins can assign custom roles.
 *
 * app-api `GET /api/roles` (was api-worker `GET /settings/roles`).
 */
export function useWorkspaceRoles(enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.roles(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{
        data?: Array<{
          id: string;
          name: string;
          description?: string;
          isSystemRole: boolean;
          memberCount: number;
        }>;
      }>('/roles');
    },
    enabled,
  });
}

/**
 * Every app installed in the workspace, flagged with whether this member is
 * assigned to it — app-api `GET /api/team-members/:id/apps` (was api-worker
 * `GET /settings/members/:id/apps`). `team:read` gated, as before.
 *
 * Rows are `MemberAppAssignment` (appCode / appName / isAssigned / assignedAt /
 * assignedBy); `appName` is resolved server-side from the same APP_NAMES map
 * the role editor uses, so brand names (not capitalised codes) render here.
 */
export function useMemberApps(memberId: string, enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.memberApps(memberId),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: unknown[] }>(`/team-members/${memberId}/apps`);
      return { success: true as const, data: result.data };
    },
    enabled: !!memberId && enabled,
  });
}

export interface MemberPermissionsData {
  effective: string[];
  rolePermissions: string[];
  memberOverrides: string[];
  /** Explicit per-member denies (a deny wins over any grant). */
  memberDenies?: string[];
  /** What the role gives, including a bare system tier's defaults. */
  inheritedPermissions?: string[];
  role: string;
  roleId: string | null;
}

/**
 * A named member's permission breakdown — app-api
 * `GET /api/team-members/:id/permissions` (was api-worker
 * `GET /settings/members/:id/permissions`). `team:read` gated, as before.
 *
 * Distinct from /api/me/permissions, which is self-only and returns a resolved
 * effective set. This splits *stored* grants into role-derived vs per-member
 * override so the panel can render inherited rows checked-but-disabled. A bare
 * system tier (OWNER/ADMIN with no custom role) therefore reports empty arrays
 * — its wildcards are not stored on the row. That is the legacy behaviour the
 * panel is built around.
 */
export function useMemberPermissions(memberId: string, enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.memberPermissions(memberId),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: MemberPermissionsData }>(
        `/team-members/${memberId}/permissions`,
      );
      return { success: true as const, data: result.data };
    },
    enabled: !!memberId && enabled,
  });
}

/**
 * Connected third-party integrations — app-api `GET /api/integrations` (was
 * api-worker `GET /settings/integrations`). Same `integrations` table; the
 * app-api route is cursor-paginated, so the rows arrive under `data` with a
 * `pagination` sibling instead of a bare `{ success, data }`.
 */
export function useIntegrations() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.integrations(),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{
        data: unknown[];
        pagination: { totalCount: number; hasMore: boolean; cursor: string | null };
      }>('/integrations?limit=100');
    },
  });
}

// =============================================================================
// Mutations
// =============================================================================

/**
 * Upsert the workspace settings blob — app-api `PUT /api/workspace-settings`
 * (was api-worker `PUT /settings/workspace`). `general:update` gated.
 *
 * Server-side this also mirrors `timezone` into the master `digest_schedules`
 * row and pushes the business/address details onto the Stripe customer, both
 * best-effort. Callers only need to know it resolved.
 */
export function useUpdateWorkspaceSettings() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const client = await getClient();
      return client.put<{ data: unknown }>('/workspace-settings', data);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: settingsKeys.workspace() });
    },
  });
}/**
 * Mint a workspace API key — app-api `POST /api/workspace-api-keys`. The
 * response carries the plaintext `key` exactly once; it is unrecoverable
 * afterwards, which is why api-keys-section.tsx shows it in a one-time dialog.
 */
export function useCreateWorkspaceApiKey() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: {
      name: string;
      description?: string;
      scopes?: string[];
    }) => {
      const client = await getClient();
      const result = await client.post<{
        data: Omit<WorkspaceApiKey, 'createdAt'> & { createdAt?: string };
      }>('/workspace-api-keys', data);
      return { success: true as const, data: result.data };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: settingsKeys.workspaceApiKeys() });
    },
  });
}

/** Revoke a workspace API key — app-api `DELETE /api/workspace-api-keys/:id` (204). */
export function useRevokeWorkspaceApiKey() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const client = await getClient();
      await client.delete<void>(`/workspace-api-keys/${id}`);
      return { success: true as const };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: settingsKeys.workspaceApiKeys() });
    },
  });
}

/**
 * Rename / re-scope a workspace API key — app-api
 * `PUT /api/workspace-api-keys/:id`. Metadata only; the key material is
 * immutable (rotating means revoking and re-issuing).
 */
export function useUpdateWorkspaceApiKey() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: {
      id: string;
      data: { name?: string; description?: string; scopes?: string[] };
    }) => {
      const client = await getClient();
      const result = await client.put<{ data: unknown }>(`/workspace-api-keys/${id}`, data);
      return { success: true as const, data: result.data };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: settingsKeys.workspaceApiKeys() });
    },
  });
}

/**
 * Update a member's name / permission overrides / contracted hours — app-api
 * `PATCH /api/team-members/:id` (was api-worker `PUT /settings/members/:id`).
 * `team:update` gated.
 *
 * Also accepts `role` / `roleId`, but prefer useUpdateMemberRole below for a
 * pure role change — same endpoint, and its name says what it does.
 */
export function useUpdateMember() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: {
      id: string;
      data: {
        name?: string;
        role?: string;
        roleId?: string;
        permissions?: string[];
        permissionDenies?: string[];
        hoursPerWeek?: string;
      };
    }) => {
      const client = await getClient();
      const result = await client.patch<{ data: { id: string } }>(`/team-members/${id}`, data);
      return { success: true as const, data: result.data };
    },
    onSuccess: (_data, variables) => {
      // Both query trees cache members — see the note in useUpdateMemberRole.
      // A name / hours write shows up in the team panel (teamKeys) too, so
      // invalidate both or the panel renders stale values.
      qc.invalidateQueries({ queryKey: settingsKeys.members() });
      qc.invalidateQueries({ queryKey: settingsKeys.memberPermissions(variables.id) });
      qc.invalidateQueries({ queryKey: teamKeys.members() });
      qc.invalidateQueries({ queryKey: teamKeys.member(variables.id) });
    },
  });
}

export function useUpdateMemberRole() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: {
      id: string;
      data: { role?: string; roleId?: string };
    }) => {
      // app-api PATCH /team-members/:id. The endpoint hard-locks the workspace
      // OWNER (403) so a member can never be demoted out of ownership here, and
      // persists the custom-role id in `roleId` (system tier in `role`). It
      // returns `{ data: { id } }`; callers only care that it resolved.
      const client = await getClient();
      await client.patch<{ data: { id: string } }>(`/team-members/${id}`, data);
      return { success: true as const };
    },
    onSuccess: (_data, variables) => {
      // Both query trees cache members:
      //   - settingsKeys.members()  → useWorkspaceMembers() directory list
      //   - teamKeys.members()      → /team-members list + per-member fetches
      // Both now read app-api, but they are separate caches: invalidate both or
      // the visible panel + team list show stale data and the role appears to
      // revert.
      qc.invalidateQueries({ queryKey: settingsKeys.members() });
      qc.invalidateQueries({ queryKey: settingsKeys.memberPermissions(variables.id) });
      qc.invalidateQueries({ queryKey: teamKeys.members() });
      qc.invalidateQueries({ queryKey: teamKeys.member(variables.id) });
    },
  });
}

/**
 * Grant or revoke a single app for a member — app-api
 * `POST /api/team-members/:id/apps/toggle` (was api-worker
 * `POST /settings/members/:id/apps/toggle`). `team:update` gated, as before:
 * this edits another member's access, so it stays OWNER/ADMIN-only. The panel
 * already disables the control unless `canManageMembers`.
 *
 * The caller (team-member-details-panel.tsx) branches on `result.success`.
 */
export function useToggleMemberApp() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, appCode, enabled }: {
      id: string;
      appCode: string;
      enabled: boolean;
    }) => {
      const client = await getClient();
      await client.post<{ data: { appCode: string; enabled: boolean } }>(
        `/team-members/${id}/apps/toggle`,
        { appCode, enabled },
      );
      return { success: true as const };
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: settingsKeys.members() });
      qc.invalidateQueries({ queryKey: settingsKeys.memberApps(variables.id) });
      qc.invalidateQueries({ queryKey: installedAppsKeys.all });
    },
  });
}



// =============================================================================
// Custom Fields — Queries
// =============================================================================

export interface CustomFieldDefinition {
  id: string;
  entityType: string;
  name: string;
  slug: string;
  description?: string | null;
  fieldType: string;
  options?: { label: string; value: string; color?: string }[] | null;
  config?: Record<string, unknown> | null;
  required?: boolean;
  sortOrder?: number;
  group?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateCustomFieldData {
  entityType: string;
  name: string;
  slug: string;
  description?: string;
  fieldType: string;
  options?: { label: string; value: string; color?: string }[];
  config?: Record<string, unknown>;
  required?: boolean;
  sortOrder?: number;
  group?: string;
}

export interface UpdateCustomFieldData {
  name?: string;
  description?: string;
  fieldType?: string;
  options?: { label: string; value: string; color?: string }[];
  config?: Record<string, unknown>;
  required?: boolean;
  sortOrder?: number;
  group?: string;
}

// Custom fields are served by app-api at /api/custom-fields (was api-worker
// /settings/custom-fields) — same table, same sub-paths (/all, /reorder, /:id).

export function useCustomFields(entityType?: string) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.customFields(entityType),
    queryFn: async () => {
      const client = await getClient();
      const query = entityType ? `?entityType=${entityType}` : '';
      const result = await client.get<{ data: CustomFieldDefinition[] }>(`/custom-fields${query}`);
      return result.data;
    },
  });
}// =============================================================================
// Custom Fields — Mutations
// =============================================================================

export function useCreateCustomField() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (data: CreateCustomFieldData) => {
      const client = await getClient();
      return client.post<{ data: CustomFieldDefinition }>('/custom-fields', data);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: settingsKeys.customFields() });
      qc.invalidateQueries({ queryKey: settingsKeys.customFieldsAll() });
      // Record panels + list grids read definitions through hooks/use-custom-fields.
      qc.invalidateQueries({ queryKey: customFieldKeys.all });
    },
  });
}

export function useUpdateCustomField() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: UpdateCustomFieldData }) => {
      const client = await getClient();
      return client.put<{ data: CustomFieldDefinition }>(`/custom-fields/${id}`, data);
    },
    onSuccess: (_d, variables) => {
      qc.invalidateQueries({ queryKey: settingsKeys.customFields() });
      qc.invalidateQueries({ queryKey: settingsKeys.customFieldsAll() });
      // Record panels + list grids read definitions through hooks/use-custom-fields.
      qc.invalidateQueries({ queryKey: customFieldKeys.all });
      qc.invalidateQueries({ queryKey: settingsKeys.customField(variables.id) });
    },
  });
}

export function useDeleteCustomField() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const client = await getClient();
      // app-api replies `{ data: { deleted: true } }` here rather than 204.
      return client.delete<{ data: { deleted: boolean } }>(`/custom-fields/${id}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: settingsKeys.customFields() });
      qc.invalidateQueries({ queryKey: settingsKeys.customFieldsAll() });
      // Record panels + list grids read definitions through hooks/use-custom-fields.
      qc.invalidateQueries({ queryKey: customFieldKeys.all });
    },
  });
}// =============================================================================
// Invitations — Queries & Mutations
// =============================================================================

interface InvitationDetails {
  workspaceId: string;
  workspaceName: string;
  role: string;
  expiresAt?: string;
  isExpired: boolean;
  isUsed: boolean;
  inviteeEmail: string;
  inviteeName: string;
}

// app-api /api/invitations/* — same paths and payload fields the legacy
// unified client used, now under the standard `{ data }` envelope. Both hooks
// keep returning the bare payload so callers are unchanged.

/**
 * What an invitation link shows before anyone signs in
 * (`/public/invitations/:token`); null when there is no such invitation.
 * Never persisted: whether it is still open changes once it is accepted.
 */
export function useInvitationPreview(token: string | undefined) {
  return useQuery({
    queryKey: settingsKeys.invitationPreview(token ?? ''),
    queryFn: () => fetchInvitationPreview(token ?? ''),
    enabled: !!token,
    retry: 1,
    staleTime: 30_000,
    meta: { persist: false },
  });
}

export function useInvitationDetails(token: string, enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: settingsKeys.invitation(token),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: InvitationDetails }>(
        `/invitations/${encodeURIComponent(token)}`,
      );
      return result.data;
    },
    enabled: !!token && enabled,
  });
}

export function useAcceptInvitation() {
  const { getClient } = useAppApiClient();
  return useMutation({
    mutationFn: async (token: string) => {
      const client = await getClient();
      const result = await client.post<{ data: AcceptedInvitation }>('/invitations/accept', { token });
      return result.data;
    },
  });
}

// =============================================================================
// App Store
// =============================================================================

export interface AvailableApp {
  code: string;
  name: string;
  description: string;
  icon: string;
  category: string;
  provider: string;
  verified: boolean;
  isInstalled: boolean;
  path?: string;
  overview?: string | null;
  features?: string[];
  howItWorks?: { title: string; description: string }[];
  version?: string;
  releasedAt?: string | null;
  websiteUrl?: string | null;
  documentationUrl?: string | null;
  contactUrl?: string | null;
  /** The gallery's pictures, in order: paths on the platform's own origin (`/app-store/<code>/<n>.webp`). */
  screenshots?: { url: string; altText: string }[];
  /** On request only (WeldReach): a workspace must be approved by WeldSuite staff before it can install the app. */
  requiresApproval?: boolean;
  /**
   * This workspace's access state for a `requiresApproval` app. Absent until app-api
   * sends it, so read it defensively (`getAppAccessState` in app/appstore/app-access-state.ts).
   */
  accessStatus?: string | null;
  /** False when the workspace's plan leaves the app out; absent from an older server. */
  includedInPlan?: boolean;
  /** The first plan on sale with the app, sent when `includedInPlan` is false. */
  availableFrom?: { slug: string; name: string } | null;
  /** False for a business app in a workspace for private people; absent from an older server. */
  isListed?: boolean;
}

// The legacy /settings app-store surface is split across two app-api routes:
//   - /api/app-catalog  — browse + install/uninstall for the workspace
//   - /api/appstore     — the per-user / per-workspace side (my-apps,
//                         installed-apps, can-manage-apps, assign-all-members)

/**
 * The published app catalog with per-workspace install status — app-api
 * `GET /api/app-catalog` (was api-worker `GET /settings/available-apps`).
 *
 * Two things had to change server-side before this could be repointed, both
 * done in W5b:
 *
 *  1. The route now projects `verified` / `releasedAt` / `websiteUrl` /
 *     `documentationUrl` / `contactUrl`. app/appstore/[code] feeds this row
 *     straight into AppDetailClient, which renders the release date next to
 *     the version and the three resource links in the sidebar — they were
 *     silently blank without these.
 *  2. `?codes=canonical` is required. By default the route back-translates
 *     `welddesk`/`weldmail` → `helpdesk`/`mail` for weldsuite-app (mobile),
 *     which is live on it. The master catalog stores the canonical codes and
 *     that is what the legacy route returned and what this UI is keyed on:
 *     `/appstore/:code` links, the `a.code === code` detail lookup, and
 *     app-store-client's APP_CODE_OVERRIDES (which keys on `mail`) all read
 *     app.code. Without the param the App Store silently reroutes and
 *     recategorises those two apps.
 *
 * `screenshots` are the listing's gallery (`packages/core/permissions/src/app-store.ts`),
 * which the app's page shows at the top (`app/appstore/[code]/app-gallery.tsx`).
 */
/**
 * Applied on read, so a list cached by an older build gets the listing too.
 * Edition flags (4.F3): the store lists only apps whose module this
 * deployment serves.
 */
export const selectListedApps = (apps: AvailableApp[]) => apps.map(withListing);
const selectOfferedApps = (apps: AvailableApp[]) => apps.filter((app) => isAppOffered(app.code)).map(withListing);

/**
 * An app's description, links and gallery as this build lists them
 * (`@weldsuite/permissions/app-store`): the pictures ship with the platform,
 * and a server still on an older catalog would send old links or none.
 */
function withListing(app: AvailableApp): AvailableApp {
  const listing = appStoreListing(app.code);
  if (!listing) return app;
  return {
    ...app,
    description: listing.description,
    websiteUrl: listing.websiteUrl,
    documentationUrl: listing.documentationUrl,
    contactUrl: listing.contactUrl,
    screenshots: listing.screenshots.map((shot) => ({ url: shot.url, altText: shot.alt })),
  };
}

export function useAvailableApps() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...settingsKeys.all, 'available-apps'] as const,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: AvailableApp[] }>('/app-catalog?codes=canonical');
      // A catalog row may still carry an old name ("CRM", "Helpdesk"): every
      // surface shows the app's product name.
      return (result.data || []).map((app) => ({ ...app, name: getAppName(app.code, app.name) }));
    },
    // Global offers every module: no filtering.
    select: offeredModules() ? selectOfferedApps : selectListedApps,
  });
}

/** Whether the App Store shows the app to this workspace. An older server doesn't say: it does then. */
export const isListedInStore = (app: Pick<AvailableApp, 'isListed'>): boolean => app.isListed !== false;

export function useAppCategories() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...settingsKeys.all, 'app-categories'] as const,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: string[] }>('/app-catalog/categories');
      return result.data || [];
    },
  });
}

// The query cache is persisted to localStorage as JSON (providers/query-provider.tsx),
// so the cached value must stay a plain array: a Set serialises to `{}` and
// rehydrates without `.has`. Older caches still hold that `{}`, hence the
// Array.isArray guard.
function toBetaAppCodeSet(codes: unknown): Set<string> {
  return new Set(Array.isArray(codes) ? (codes as string[]) : []);
}

/**
 * Codes of the apps an admin flagged as Beta in the admin console (canonical
 * codes, plus `weldagent` for the built-in agents entry). Drives the BETA
 * badge in the sidebars. Rarely changes, so it is cached for a while.
 */
export function useBetaAppCodes() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...settingsKeys.all, 'beta-apps'] as const,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: string[] }>('/app-catalog/beta');
      return result.data || [];
    },
    select: toBetaAppCodeSet,
    staleTime: 5 * 60 * 1000,
  });
}

export function useCanManageApps() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...settingsKeys.all, 'can-manage-apps'] as const,
    staleTime: SHELL_QUERY_STALE_TIME_MS,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: { canManage: boolean } }>('/appstore/can-manage-apps');
      return result.data?.canManage ?? false;
    },
  });
}
/**
 * Install an app for the workspace.
 *
 * The legacy worker took `assignToAllMembers` as a flag on the install body;
 * app-api splits that into two calls — install via /api/app-catalog, then the
 * bulk grant via /api/appstore. The grant only runs once the install succeeds,
 * matching the legacy ordering. A failed grant does not undo the install, so it
 * is no error: `assignFailed` says the app is there but the members don't have it.
 */
export function useInstallApp() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ appCode, assignToAllMembers = false }: { appCode: string; assignToAllMembers?: boolean }) => {
      const client = await getClient();
      const result = await client.post<{ data: unknown }>(`/app-catalog/${appCode}/install`, {});
      let assignFailed = false;
      if (assignToAllMembers) {
        try {
          await client.post<{ data: { appCode: string; assignedCount: number } }>(
            `/appstore/apps/${appCode}/assign-all-members`,
            {},
          );
        } catch (error) {
          console.error('Failed to assign the installed app to all members:', error);
          assignFailed = true;
        }
      }
      return { ...result, assignFailed };
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'available-apps'] });
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'installed-apps'] });
      qc.invalidateQueries({ queryKey: installedAppsKeys.all });
    },
  });
}

export function useUninstallApp() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (appCode: string) => {
      const client = await getClient();
      // app-api answers 204 here (legacy replied `{ success: true }`).
      return client.delete<void>(`/app-catalog/${appCode}/install`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'available-apps'] });
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'installed-apps'] });
      qc.invalidateQueries({ queryKey: installedAppsKeys.all });
    },
  });
}

// =============================================================================
// User Preferences
// =============================================================================

export interface DayHours {
  isOpen: boolean;
  openTime?: string;
  closeTime?: string;
  breaks?: { start: string; end: string }[];
}

export interface WorkingHours {
  monday?: DayHours;
  tuesday?: DayHours;
  wednesday?: DayHours;
  thursday?: DayHours;
  friday?: DayHours;
  saturday?: DayHours;
  sunday?: DayHours;
}

export interface UserPreferences {
  theme: 'system' | 'light' | 'dark';
  fontSize: number;
  language: string;
  dateFormat: string;
  timeFormat: string;
  timezone: string;
  notifications?: {
    email?: boolean;
    push?: boolean;
    desktop?: boolean;
    sound?: boolean;
  };
  uiPreferences?: {
    sidebarCollapsed?: boolean;
    compactMode?: boolean;
    showWelcome?: boolean;
    defaultView?: string;
    sidebarAppOrder?: string[];
    onboardingCompleted?: boolean;
    onboardingCompletedAt?: string;
    primaryRole?: string;
    /** WeldMail: account to open by default (accountId or 'unified'). null = no preference. */
    mailDefaultAccountId?: string | null;
    /** WeldMail: last account/view the user opened (accountId or 'unified'). Fallback landing. */
    mailLastAccountId?: string | null;
    /** WeldChat: path of the last page the user had open (`/weldchat/...`). `/weldchat` lands here. */
    weldchatLastPath?: string | null;
    /** WeldChat: the user's drag-and-drop order of each sidebar group (group key → channel ids). */
    weldchatSidebarOrder?: Record<string, string[]>;
    /** WeldBoard: the colours the user saved in the board's colour pickers (hex, newest first). */
    weldboardColors?: string[];
    /** WeldFlow: place its tasks in free calendar slots. Absent = `autoScheduleTasks`, else true. */
    autoScheduleFlowTasks?: boolean;
    /** WeldCRM: place CRM-linked tasks in free calendar slots. Absent = `autoScheduleTasks`, else true. */
    autoScheduleCrmTasks?: boolean;
    /** Legacy switch both apps shared; read as the fallback, no longer written. */
    autoScheduleTasks?: boolean;
    /** WeldFlow: visible project tabs, in display order. Absent = every tab in the default order. */
    weldflowProjectTabs?: string[];
    /** WeldFlow: the user's own order of the projects in the sidebar (project ids). */
    weldflowSidebarProjectOrder?: string[];
    /** WeldCalendar: move unfinished auto-scheduled tasks forward each night. Absent = true. */
    autoRescheduleTasks?: boolean;
    /** WeldBooks: the dashboard overview's charts, in display order; absent or null = the default overview. Read through `parseDashboardCharts`. */
    weldbooksOverviewCharts?: unknown;
    /** Home: show "Ready for you" above the widgets. Absent = true. */
    homeReady?: boolean;
    /** WeldForms: how the person arranged the charts on each form's Results tab (form id → layout). Read through `parseResultsLayout`. */
    weldformsResultsLayouts?: Record<string, unknown>;
    homeWidgets?: {
      slots: [
        { widgetId: string; settings: Record<string, unknown> } | null,
        { widgetId: string; settings: Record<string, unknown> } | null,
      ];
    };
  };
  workingHours?: WorkingHours | null;
}
// ---------------------------------------------------------------------------
// User preferences — backed by `app-api` at /api/user-preferences. The legacy
// /settings/preferences routes in api-worker still exist for back-compat with
// other clients, but the platform now talks to app-api exclusively.
// ---------------------------------------------------------------------------

export function useUserPreferences() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...settingsKeys.all, 'preferences'] as const,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: UserPreferences }>('/user-preferences');
      return result.data;
    },
  });
}

export function useUpdateUserPreferences() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (preferences: Partial<UserPreferences>) => {
      const client = await getClient();
      return client.put<{ data: UserPreferences }>('/user-preferences', preferences);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'preferences'] });
    },
  });
}

export function useUpdateTheme() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (theme: 'system' | 'light' | 'dark') => {
      const client = await getClient();
      return client.patch<{ data: { theme: string } }>('/user-preferences/theme', { theme });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'preferences'] });
    },
  });
}

export function useUpdateFontSize() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (fontSize: number) => {
      const client = await getClient();
      return client.patch<{ data: { fontSize: number } }>('/user-preferences/font-size', { fontSize });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'preferences'] });
    },
  });
}
export const preferencesKey = [...settingsKeys.all, 'preferences'] as const;

// Optimistically patch the cached uiPreferences so landing prefs feel instant;
// rolls back on error and, with `resync`, re-reads the server copy on settle.
// Without `resync` it still re-reads when it cancelled a fetch in flight (e.g.
// the first preferences load on a cold start), or that fetch would be lost.
function useLandingPreferenceMutation(
  key: 'mailDefaultAccountId' | 'mailLastAccountId' | 'weldchatLastPath',
  { resync = true }: { resync?: boolean } = {},
) {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (value: string | null) => {
      const client = await getClient();
      return client.put<{ data: UserPreferences }>('/user-preferences', {
        uiPreferences: { [key]: value },
      });
    },
    onMutate: async (value) => {
      const interruptedFetch = qc.isFetching({ queryKey: preferencesKey }) > 0;
      await qc.cancelQueries({ queryKey: preferencesKey });
      const previous = qc.getQueryData<UserPreferences>(preferencesKey);
      if (previous) {
        qc.setQueryData<UserPreferences>(preferencesKey, {
          ...previous,
          uiPreferences: { ...previous.uiPreferences, [key]: value },
        });
      }
      return { previous, interruptedFetch };
    },
    onError: (_err, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(preferencesKey, ctx.previous);
    },
    onSettled: (_data, _err, _vars, ctx) => {
      if (resync || ctx?.interruptedFetch) qc.invalidateQueries({ queryKey: preferencesKey });
    },
  });
}

/** Pin (or clear, with `null`) the WeldMail account to open by default. */
export function useUpdateMailDefaultAccount() {
  return useLandingPreferenceMutation('mailDefaultAccountId');
}

/** Record the last WeldMail account/view the user opened (landing fallback). */
export function useUpdateMailLastAccount() {
  return useLandingPreferenceMutation('mailLastAccountId');
}

/**
 * Record the last WeldChat page the user had open. Written on every page change
 * inside WeldChat, so it skips the re-read: the optimistic value is what the
 * server merges in.
 */
export function useUpdateWeldchatLastPath() {
  return useLandingPreferenceMutation('weldchatLastPath', { resync: false });
}

// =============================================================================
// Grid Views
// =============================================================================

// app-api /api/grid-views/:gridName (was api-worker /settings/grid-views/:gridName).

/** Query key of one grid's saved view; the entity grid writes the cache after each save. */
export const gridViewQueryKey = (gridName: string) =>
  [...settingsKeys.all, 'grid-view', gridName] as const;

export function useGridViewSettings(gridName: string, enabled = true) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: gridViewQueryKey(gridName),
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{
        data: { columnVisibility: Record<string, boolean>; columnWidths: Record<string, number> } | null;
      }>(`/grid-views/${gridName}`);
      return result.data;
    },
    enabled: !!gridName && enabled,
  });
}

export function useUpdateGridView() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (params: {
      gridName: string;
      data: { columnVisibility: Record<string, boolean>; columnWidths: Record<string, number> };
    }) => {
      const client = await getClient();
      return client.put<{ data: unknown }>(`/grid-views/${params.gridName}`, params.data);
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'grid-view', variables.gridName] });
    },
  });
}

// =============================================================================
// Storage — intentionally absent.
//
// This file used to carry useGenerateUploadUrl / useConfirmUpload /
// useGetFileUrl / useDeleteFile, all pointed at /settings/storage/*. That
// prefix never existed in api-worker (its only upload surface is
// /crm/calls/upload-url), so every one of them 404'd. All four were also
// unexported with zero references repo-wide — unreachable even through
// hooks/queries/index.ts's `export *`. Deleted in W5b rather than ported.
//
// The real upload path is app-api /api/storage (generate-upload-url +
// confirm-upload), which callers invoke directly through useAppApiClient()
// rather than through a hook here — see app/settings/general/
// business-settings-form.tsx, app/weldchat/components/message-input.tsx and
// welddesk's conversation-detail-client.tsx.
// =============================================================================

// =============================================================================
// Working Hours
// =============================================================================

// app-api /api/working-hours (was api-worker /settings/working-hours,
// /settings/team/working-hours and /settings/members/:id/working-hours).

export function useWorkingHours() {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...settingsKeys.all, 'working-hours'] as const,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: { workingHours: WorkingHours | null } }>('/working-hours');
      return result.data.workingHours;
    },
  });
}

export function useUpdateWorkingHours() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (workingHours: WorkingHours) => {
      const client = await getClient();
      return client.put<{ data: { workingHours: WorkingHours } }>('/working-hours', { workingHours });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'working-hours'] });
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'preferences'] });
    },
  });
}
export function useMemberWorkingHours(memberId: string | null | undefined) {
  const { getClient } = useAppApiClient();
  return useQuery({
    queryKey: [...settingsKeys.all, 'member-working-hours', memberId] as const,
    enabled: !!memberId,
    queryFn: async () => {
      const client = await getClient();
      const result = await client.get<{ data: { workingHours: WorkingHours | null } }>(
        `/working-hours/members/${memberId}`,
      );
      return result.data.workingHours;
    },
  });
}

export function useUpdateMemberWorkingHours() {
  const { getClient } = useAppApiClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ memberId, workingHours }: { memberId: string; workingHours: WorkingHours }) => {
      const client = await getClient();
      return client.put<{ data: { memberId: string; workingHours: WorkingHours } }>(
        `/working-hours/members/${memberId}`,
        { workingHours },
      );
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'team-working-hours'] });
      qc.invalidateQueries({ queryKey: [...settingsKeys.all, 'member-working-hours', variables.memberId] });
    },
  });
}
