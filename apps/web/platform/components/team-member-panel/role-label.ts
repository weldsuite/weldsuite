/**
 * Human-readable label for a workspace role.
 *
 * Lives in its own module rather than in team-member-details-panel.tsx so the
 * profile tabs can use it too: that panel imports the tabs, so a tab importing
 * back from the panel would close an import cycle.
 */
export function getRoleLabel(role: string): string {
  switch (role) {
    case 'OWNER': return 'Owner';
    case 'ADMIN': return 'Admin';
    case 'MEMBER': return 'Member';
    case 'VIEWER': return 'Viewer';
    default:
      // A custom-role id (e.g. `role_…`) whose name hasn't resolved from the
      // workspace-roles list yet. Don't masquerade it as "Member" — that made an
      // assigned custom role look like it had silently fallen back to Member.
      return role.startsWith('role_') ? 'Custom role' : 'Member';
  }
}

const SYSTEM_TIERS = ['OWNER', 'ADMIN', 'MEMBER', 'VIEWER'];

/**
 * The role a member has, as the role picker knows it: the tier (`ADMIN`) for a
 * system role, the row's id for a custom one. A member can carry the id of a
 * system role too (someone invited as Admin does), which is the tier, not a
 * custom role.
 */
export function memberRoleValue(
  member: Readonly<{ role?: string; roleId?: string | null }> | null | undefined,
  workspaceRoles: ReadonlyArray<Readonly<{ id: string; name: string; isSystemRole: boolean }>>,
): string {
  const tier = member?.role || 'MEMBER';
  if (!member?.roleId) return tier;
  const role = workspaceRoles.find((candidate) => candidate.id === member.roleId);
  if (!role?.isSystemRole) return member.roleId;
  const name = role.name.toUpperCase();
  return SYSTEM_TIERS.includes(name) ? name : tier;
}
