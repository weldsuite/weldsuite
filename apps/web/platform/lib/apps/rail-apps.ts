import type { InstalledApp } from '@/lib/api/apps';
import { rememberAppCodes, sortByAppOrder } from './app-rail-order';

/**
 * WeldAgent isn't an installed app (every workspace has it when the edition
 * offers the agent module), but it sits in the rail's app list like one so it
 * can be dragged between the other apps and keeps its slot in the saved order.
 */
export const WELDAGENT_RAIL_CODE = 'weldagent';

/** Path an app's rail icon links to: WeldApps (`appType: 'user'`) are hosted
 * at `/apps/{code}`, WeldObjects at `/objects/{code}`, first-party system apps
 * keep their own `/{code}` top-level route, and WeldAgent lives at `/agents`. */
export function railAppHref(appCode: string, appType?: 'system' | 'user' | 'object'): string {
  if (appCode === WELDAGENT_RAIL_CODE) return '/agents';
  if (appType === 'user') return `/apps/${appCode}`;
  // WeldObjects are first-party UI over user-defined schema, so they get a real
  // platform route rather than the sandboxed /apps/ iframe host.
  if (appType === 'object') return `/objects/${appCode}`;
  return `/${appCode}`;
}

/**
 * How the rail shows the icon of an app that isn't open: grey, in colour on
 * hover. In dark mode the logos turn into one grey silhouette: their own
 * colours differ too much in brightness, and the dark ones would vanish. A
 * WeldApp's icon may be any image, a dark one too, so that one only loses its
 * colour and isn't dimmed as far.
 */
export function railIconInactiveClass(appType?: InstalledApp['appType']): string {
  const grey = 'grayscale opacity-60 group-hover:grayscale-0 group-hover:opacity-100';
  if (appType === 'user') return grey;
  return `${grey} dark:opacity-35 dark:brightness-0 dark:invert dark:group-hover:opacity-100 dark:group-hover:brightness-100 dark:group-hover:invert-0`;
}

/**
 * The installed apps plus WeldAgent when the edition offers it. Where each one
 * sits is up to the rail's order (`rememberRailAppCodes`).
 */
export function withAgentRailApp(
  installedApps: InstalledApp[],
  agent: { offered: boolean; name: string },
): InstalledApp[] {
  if (!agent.offered || installedApps.some((a) => a.appCode === WELDAGENT_RAIL_CODE)) {
    return installedApps;
  }
  return [
    ...installedApps,
    {
      id: WELDAGENT_RAIL_CODE,
      workspaceId: '',
      appCode: WELDAGENT_RAIL_CODE,
      name: agent.name,
      status: 'active',
      installedAt: '',
      displayOrder: installedApps.length,
      appType: 'system',
    },
  ];
}

/**
 * The rail's known order (see `app-rail-order.ts`) with the apps it shows now.
 * Installed apps the order doesn't have yet are placed by `rememberAppCodes`
 * from the server's order, and WeldAgent, when the edition offers it and the
 * order lacks it, goes after them. Once the order holds WeldAgent it keeps its
 * slot like an installed app: apps installed later go below it.
 */
export function rememberRailAppCodes(
  known: readonly string[],
  installedApps: readonly InstalledApp[],
  agentOffered: boolean,
): string[] {
  const out = rememberAppCodes(known, installedApps.map((a) => a.appCode));
  if (agentOffered && !out.includes(WELDAGENT_RAIL_CODE)) out.push(WELDAGENT_RAIL_CODE);
  return out;
}

/**
 * The rail's apps, WeldAgent included, in the user's saved order (`null` when
 * they never dragged): what the desktop rail shows, for rails that only
 * display it.
 */
export function orderRailApps(
  installedApps: InstalledApp[],
  savedOrder: readonly string[] | null,
  agent: { offered: boolean; name: string },
): InstalledApp[] {
  return sortByAppOrder(
    withAgentRailApp(installedApps, agent),
    rememberRailAppCodes(savedOrder ?? [], installedApps, agent.offered),
  );
}
