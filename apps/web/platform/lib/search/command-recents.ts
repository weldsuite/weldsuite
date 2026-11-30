/**
 * Pages opened from the command palette, per workspace.
 * Separate from entity recents (`recents.ts`): those are records, these are commands.
 */

export interface RecentCommand {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  ts: number;
}

const MAX = 5;
const KEY = (workspaceId: string) => `weldsuite.cmdk.commands.${workspaceId}`;

function isBrowser() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
}

export function getRecentCommands(workspaceId: string | null | undefined): RecentCommand[] {
  if (!workspaceId || !isBrowser()) return [];
  try {
    const raw = window.localStorage.getItem(KEY(workspaceId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is RecentCommand =>
        !!item &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.href === 'string',
    );
  } catch {
    return [];
  }
}

export function pushRecentCommand(
  workspaceId: string | null | undefined,
  item: Omit<RecentCommand, 'ts'>,
): void {
  if (!workspaceId || !isBrowser()) return;
  try {
    const current = getRecentCommands(workspaceId);
    const filtered = current.filter((recent) => recent.id !== item.id);
    const next: RecentCommand[] = [{ ...item, ts: Date.now() }, ...filtered].slice(0, MAX);
    window.localStorage.setItem(KEY(workspaceId), JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

/** Ids an older build stored for a page that has since moved to another command. */
const RENAMED_COMMAND_IDS: Readonly<Record<string, string>> = {
  'nav:weldagent': 'nav:agents',
};

/**
 * The recents as the palette's current commands name them. A recent keeps the
 * title it had when it was opened, so one saved before a rename (or by a build
 * that labelled WeldAgent "Weldagent" and linked a dead `/weldagent`) would
 * keep showing it. A recent whose command is gone is dropped if it was one of
 * the renamed ids (its page no longer exists), else kept as stored.
 */
export function resolveRecentCommands(
  recents: readonly RecentCommand[],
  commands: readonly { id: string; title: string; subtitle: string; href?: string }[],
): RecentCommand[] {
  const byId = new Map(commands.map((command) => [command.id, command]));
  const seen = new Set<string>();
  const out: RecentCommand[] = [];
  for (const recent of recents) {
    const id = RENAMED_COMMAND_IDS[recent.id] ?? recent.id;
    if (seen.has(id)) continue;
    const current = byId.get(id);
    if (!current && id !== recent.id) continue;
    seen.add(id);
    out.push(
      current?.href
        ? { id, title: current.title, subtitle: current.subtitle, href: current.href, ts: recent.ts }
        : recent,
    );
  }
  return out;
}
