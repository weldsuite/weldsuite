import { useCallback, useEffect, useState } from 'react';
import { usePermissions } from '@weldsuite/permissions/react';
import type { MenuGroupProps, MenuItemProps } from '@/components/app-sidebar-layout';
import { menuPermissionAllows } from '@/components/layout/menu-permission';
import { useMyHr, useMyHrOverview } from '@/hooks/queries/use-weldhr-queries';
import { usePathname } from '@/lib/router';
import { MY_HR_GROUP_KEY, MY_HR_PATHS } from '../access';
import { useMyPayroll } from '../me/components/my-payroll';

const COLLAPSED_STORAGE_KEY = 'weldhr:sidebar:my-hr-collapsed';

export interface WeldhrMenuState {
  /** Whether the member has an active employee record; undefined while that is still loading. */
  hasEmployee: boolean | undefined;
  /** Whether My HR → Payroll applies to this member (on payroll, or has payslips). */
  myPayroll: boolean;
  collapsed: boolean;
  pathname: string;
  /**
   * Open onboarding tasks, coaching + evaluations waiting for an acknowledgement,
   * and missing payroll details + unsigned tax forms, and announcements not opened yet.
   */
  counts: { tasks: number; reviews: number; payroll: number; announcements: number };
  /** The sidebar's own check: owner, or holds the permission. */
  canSee: (permission: string) => boolean;
  onToggleCollapse: () => void;
}

/** The My HR item the current page belongs to: the longest href that matches. */
function activeItem(items: MenuItemProps[], pathname: string): MenuItemProps | undefined {
  return items
    .filter((item) => pathname === item.href || pathname.startsWith(item.href + '/'))
    .sort((a, b) => b.href.length - a.href.length)[0];
}

function isMyHrPath(pathname: string): boolean {
  return pathname === MY_HR_PATHS.overview || pathname.startsWith(MY_HR_PATHS.overview + '/');
}

const COUNTED: Partial<Record<string, keyof WeldhrMenuState['counts']>> = {
  [MY_HR_PATHS.tasks]: 'tasks',
  [MY_HR_PATHS.reviews]: 'reviews',
  [MY_HR_PATHS.payroll]: 'payroll',
  [MY_HR_PATHS.announcements]: 'announcements',
};

/** Puts each count on its My HR item as a badge; a zero count shows none. */
function withCounts(items: MenuItemProps[], counts: WeldhrMenuState['counts']): MenuItemProps[] {
  return items.map((item) => {
    const key = COUNTED[item.href];
    const count = key ? counts[key] : 0;
    return count > 0 ? { ...item, badge: String(count) } : item;
  });
}

/**
 * Shapes the static WeldHR menu (MODULE_CONFIGS.weldhr) for the member:
 *
 * - An employee (My HR, no team view) gets the My HR group and nothing else.
 *   Without an employee record that group is just Overview, which explains
 *   that HR still has to add them.
 * - Someone with the team view gets My HR on top, collapsible, but only once
 *   it is known they have an employee record of their own. An owner or admin
 *   who isn't on the staff list only sees its Overview, while they are on a
 *   My HR page.
 * - Collapsed, the group keeps showing the page you're on.
 * - My HR → Payroll shows only once the member is on payroll.
 */
export function adjustWeldhrMenu(groups: MenuGroupProps[], state: WeldhrMenuState): MenuGroupProps[] {
  const myHrGroup = groups.find((group) => group.groupKey === MY_HR_GROUP_KEY);
  if (!myHrGroup) return groups;
  const myHr = { ...myHrGroup, items: myHrGroup.items.filter((item) => item.href !== MY_HR_PATHS.payroll || state.myPayroll) };
  const teamGroups = groups.filter((group) => group !== myHrGroup);

  const allowed = (item: MenuItemProps) => menuPermissionAllows(item.permission, state.canSee);
  if (!myHr.items.some(allowed)) return teamGroups;
  const hasTeamView = teamGroups.some((group) => group.items.some(allowed));

  if (!hasTeamView) {
    const items =
      state.hasEmployee === false
        ? myHr.items.filter((item) => item.href === MY_HR_PATHS.overview)
        : withCounts(myHr.items, state.counts);
    return [{ ...myHr, items }, ...teamGroups];
  }

  if (state.hasEmployee !== true) {
    // On My HR itself the menu still says where you are, instead of marking the dashboard.
    if (!isMyHrPath(state.pathname)) return teamGroups;
    return [{ ...myHr, items: myHr.items.filter((item) => item.href === MY_HR_PATHS.overview) }, ...teamGroups];
  }

  const items = withCounts(myHr.items, state.counts);
  const current = activeItem(items, state.pathname);
  return [
    {
      ...myHr,
      items: state.collapsed ? (current ? [current] : []) : items,
      collapsed: state.collapsed,
      onToggleCollapse: state.onToggleCollapse,
    },
    ...teamGroups,
  ];
}

/** The remembered collapse state of My HR; expanded when storage is unavailable. */
function readCollapsed(): boolean {
  try {
    return globalThis.localStorage?.getItem(COLLAPSED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Remembers the collapse state for the next visit, where storage allows. */
function writeCollapsed(collapsed: boolean) {
  try {
    globalThis.localStorage?.setItem(COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    // Storage blocked (private window): the toggle still works for this visit.
  }
}

/**
 * Loads what `adjustWeldhrMenu` needs (employee record, counts, payroll, the
 * collapse state) and returns the `adjust` the sidebar applies to the static
 * WeldHR menu. Outside WeldHR (`enabled` false) it leaves the menu alone.
 */
export function useWeldhrSidebarItems(enabled: boolean) {
  const pathname = usePathname();
  const { can, isOwner } = usePermissions();
  const canSelf = enabled && (isOwner || can('employees:self'));
  const self = useMyHr({ enabled: canSelf });
  const employee = self.data?.employee;
  const overview = useMyHrOverview({ enabled: canSelf && Boolean(employee) });
  const payroll = useMyPayroll(canSelf && Boolean(employee));
  const [collapsed, setCollapsed] = useState(readCollapsed);

  const onToggleCollapse = useCallback(() => setCollapsed((previous) => !previous), []);
  useEffect(() => writeCollapsed(collapsed), [collapsed]);

  let hasEmployee: boolean | undefined;
  if (self.data) hasEmployee = Boolean(employee);
  else if (self.isError) hasEmployee = false;

  const tasks = overview.data?.openTasks ?? 0;
  const reviews = overview.data ? overview.data.toAcknowledge.coaching + overview.data.toAcknowledge.evaluations : 0;
  const announcements = overview.data?.unreadAnnouncements ?? 0;

  const adjust = useCallback(
    (groups: MenuGroupProps[]): MenuGroupProps[] => {
      if (!enabled) return groups;
      return adjustWeldhrMenu(groups, {
        hasEmployee,
        myPayroll: payroll.show,
        collapsed,
        pathname,
        counts: { tasks, reviews, payroll: payroll.todo, announcements },
        canSee: (permission) => isOwner || can(permission),
        onToggleCollapse,
      });
    },
    [enabled, hasEmployee, payroll.show, payroll.todo, collapsed, pathname, tasks, reviews, announcements, isOwner, can, onToggleCollapse],
  );

  return { adjust };
}
