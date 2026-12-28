/** Built-in roles are stored in English; the UI names and describes them in the user's language. */

const SYSTEM_ROLE_KEYS = ['owner', 'admin', 'member', 'viewer'] as const;

type Translate = (key: string) => string;
type RoleText = Readonly<{ name: string; description?: string | null; isSystemRole?: boolean | null }>;

function systemRoleKey(role: RoleText) {
  if (!role.isSystemRole) return undefined;
  return SYSTEM_ROLE_KEYS.find((key) => key === role.name.trim().toLowerCase());
}

export function roleDisplayName(role: RoleText, t: Translate): string {
  const key = systemRoleKey(role);
  return key ? t(`sweep.settings.team.roles.${key}`) : role.name;
}

export function roleDisplayDescription(role: RoleText, t: Translate): string {
  const key = systemRoleKey(role);
  return key ? t(`sweep.settings.roles.systemDescriptions.${key}`) : role.description || '';
}
