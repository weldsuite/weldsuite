
import * as React from 'react';
import { usePathname } from '@/lib/router';
import { AppSidebarLayout, type MenuGroupProps, type UserInfo, type Workspace } from '@/components/app-sidebar-layout';
import { CreateWorkspaceDialog } from '@/components/workspace/create-workspace-dialog';
import { useI18n } from '@/lib/i18n/provider';
import { useWorkspace } from '@/contexts/workspace-context';
import { usePermissions } from '@weldsuite/permissions/react';
import { menuPermissionAllows } from './menu-permission';
import { MODULE_CONFIGS, getModuleKey } from './module-sidebar-configs';
import { buildUserAppSidebarConfig, type UserAppNavItem } from './user-app-sidebar';
import { buildCustomObjectSidebarConfig } from './custom-object-sidebar';
import type { InstalledApp } from '@/lib/api/apps';
import { useInstalledUserApps } from '@/hooks/queries/use-user-apps-queries';
import { useCrmSidebarItems } from '@/app/weldcrm/hooks/use-crm-sidebar-items';
import { useCommerceSidebarItems } from '@/app/weldcommerce/lib/use-commerce-sidebar-items';
import { useStashSidebarItems } from '@/app/weldstash/lib/use-stash-sidebar-items';
import { useWelddataSidebarItems } from '@/app/welddata/hooks/use-welddata-sidebar-items';
import { useMailSidebarItems } from '@/app/weldmail/hooks/use-mail-sidebar-items';
import { useProjectsSidebarItems } from '@/app/weldflow/hooks/use-projects-sidebar-items';
import { useWeldchatSidebarItems } from '@/app/weldchat/hooks/use-weldchat-sidebar-items';
import { useCalendarSidebarItems } from '@/app/weldcalendar/hooks/use-calendar-sidebar-items';
import { useHomeSidebarItems } from '@/app/use-home-sidebar-items';
import { useAgentsSidebarItems } from '@/app/agents/hooks/use-agents-sidebar-items';
import { useWeldconnectSidebarItems } from '@/app/weldconnect/hooks/use-weldconnect-sidebar-items';
import { useWeldknowSidebarItems } from '@/app/weldknow/hooks/use-weldknow-sidebar-items';
import { useWeldbooksSidebarItems } from '@/app/weldbooks/hooks/use-weldbooks-sidebar-items';
import { useWeldhrSidebarItems } from '@/app/weldhr/hooks/use-weldhr-sidebar-items';
import { useWelddeskSidebarItems } from '@/app/welddesk/hooks/use-welddesk-sidebar-items';
import { useWeldmeetSidebarItems } from '@/app/weldmeet/components/use-weldmeet-sidebar-items';
import { useWeldmergeSidebarItems } from '@/app/weldmerge/hooks/use-weldmerge-sidebar-items';
import { useOfficeSidebarItems } from '@/components/office-home/use-office-sidebar-items';
import { useWeldinsightsSidebarItems } from '@/app/weldinsights/hooks/use-weldinsights-sidebar-items';
import { useSettingsSidebarItems } from '@/app/settings/hooks/use-settings-sidebar-items';
import { isRouteOffered } from '@/lib/edition-routes';
import { resolveAppCode } from '@/lib/apps/app-registry';
import { useBetaAppCodes } from '@/hooks/queries/use-settings-queries';
import { EntitySwitcher } from '@/components/accounting/entity-switcher';
import { WeldhrEntitySwitcher } from '@/app/weldhr/components/entity-switcher';
import { WeldPanelProjectSwitcher } from '@/app/weldpanel/components/project-switcher';
import { WeldPanelSidebarUsage } from '@/app/weldpanel/components/sidebar-usage';
import { isAnalysisPath } from '@/app/weldpanel/lib/analysis-kinds';
import { markCallHistory } from '@/app/weldcall/lib/call-sidebar';
import { useSyncHrLegalEntity } from '@/hooks/use-current-legal-entity';

interface UnifiedModuleSidebarProps {
  user?: UserInfo;
  currentWorkspace?: Workspace | null;
  workspaces?: Workspace[];
  /** The shell's installed-app list; custom objects are read from it. */
  installedApps?: InstalledApp[];
}

function readNavigation(manifest: Record<string, unknown> | null | undefined): UserAppNavItem[] | null {
  const raw = manifest?.navigation;
  if (!Array.isArray(raw)) return null;
  const items: UserAppNavItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    if (typeof row.id !== 'string' || typeof row.label !== 'string' || typeof row.path !== 'string') {
      continue;
    }
    items.push({
      id: row.id,
      label: row.label,
      path: row.path,
      icon: typeof row.icon === 'string' ? row.icon : undefined,
      permission: typeof row.permission === 'string' ? row.permission : undefined,
      group: typeof row.group === 'string' ? row.group : undefined,
    });
  }
  return items.length > 0 ? items : null;
}

/**
 * The sidebar of the module the current route is in: its static menu plus the
 * module's own dynamic items, then filtered by the member's permissions.
 */
export function UnifiedModuleSidebar({ user, currentWorkspace, workspaces = [], installedApps }: Readonly<UnifiedModuleSidebarProps>) {
  const pathname = usePathname();
  const { t } = useI18n();
  const { switchWorkspace } = useWorkspace();
  const { isOwner, can } = usePermissions();
  const [showCreateDialog, setShowCreateDialog] = React.useState(false);

  // Edition flags (4.F3): no sidebar (and none of its requests) for a module
  // this deployment doesn't serve; the page says it isn't available.
  const routeKey = getModuleKey(pathname);
  const moduleKey = routeKey && isRouteOffered(`/${routeKey}`) ? routeKey : null;
  const { data: betaAppCodes } = useBetaAppCodes();
  const userAppCode = moduleKey?.startsWith('user-app:') ? moduleKey.slice('user-app:'.length) : null;
  const { data: installedUserApps } = useInstalledUserApps(!!userAppCode);
  const installedUserApp = userAppCode
    ? installedUserApps?.find((app) => app.appCode === userAppCode)
    : undefined;

  const userAppConfig = React.useMemo(() => {
    if (!userAppCode || !installedUserApp) return null;
    return buildUserAppSidebarConfig({
      appCode: userAppCode,
      name: installedUserApp.name,
      icon: installedUserApp.icon,
      navigation: readNavigation(installedUserApp.manifest),
      defaultGroupLabel: t.navigation.moduleSidebar.groups.general,
    });
  }, [userAppCode, installedUserApp, t.navigation.moduleSidebar.groups.general]);

  // Custom objects come from the shell's installed-app list (active objects the
  // member may read), which is already loaded for the rail, so no extra fetch.
  const objectSlug = moduleKey?.startsWith('object:') ? moduleKey.slice('object:'.length) : null;
  const objectApp = objectSlug
    ? installedApps?.find((app) => app.appType === 'object' && app.appCode === objectSlug)
    : undefined;

  const objectConfig = React.useMemo(() => {
    if (!objectApp) return null;
    return buildCustomObjectSidebarConfig({
      id: objectApp.id,
      slug: objectApp.appCode,
      labelPlural: objectApp.name,
      icon: objectApp.icon,
    });
  }, [objectApp]);

  // ALL hooks called unconditionally (React rules)
  const crmItems = useCrmSidebarItems(moduleKey === 'weldcrm');
  const commerceItems = useCommerceSidebarItems(moduleKey === 'weldcommerce');
  const stashItems = useStashSidebarItems(moduleKey === 'weldstash');
  const welddataItems = useWelddataSidebarItems(moduleKey === 'welddata');
  const mailItems = useMailSidebarItems(moduleKey === 'weldmail');
  const projectsItems = useProjectsSidebarItems(moduleKey === 'weldflow');
  const weldchatItems = useWeldchatSidebarItems(moduleKey === 'weldchat');
  const calendarItems = useCalendarSidebarItems(moduleKey === 'weldcalendar');
  const homeItems = useHomeSidebarItems(moduleKey === 'home');
  const agentsItems = useAgentsSidebarItems(moduleKey === 'agents');
  const weldconnectItems = useWeldconnectSidebarItems(moduleKey === 'weldconnect');
  const weldknowItems = useWeldknowSidebarItems(moduleKey === 'weldknow');
  const weldbooksItems = useWeldbooksSidebarItems(moduleKey === 'weldbooks');
  // Runs before the HR sidebar queries so they carry the selected legal entity.
  const hrEntity = useSyncHrLegalEntity(moduleKey === 'weldhr');
  const weldhrItems = useWeldhrSidebarItems(moduleKey === 'weldhr');
  const welddeskItems = useWelddeskSidebarItems(moduleKey === 'welddesk');
  const weldmeetItems = useWeldmeetSidebarItems(moduleKey === 'weldmeet');
  const weldmergeItems = useWeldmergeSidebarItems(moduleKey === 'weldmerge');
  const weldinsightsItems = useWeldinsightsSidebarItems(moduleKey === 'weldinsights');
  const officeItems = useOfficeSidebarItems(moduleKey);
  const settingsItems = useSettingsSidebarItems(moduleKey === 'settings');

  const config =
    userAppConfig ?? objectConfig ?? (moduleKey && !userAppCode && !objectSlug ? MODULE_CONFIGS[moduleKey] : null);
  if (!config) return null;

  // Build final menu items
  const staticItems = config.getMenuItems(t);
  let menuItems: MenuGroupProps[];
  let extraProps: Record<string, unknown> = {};

  switch (moduleKey) {
    case 'weldcrm':
      menuItems = [...crmItems.adjust(staticItems), ...crmItems.menuGroups];
      break;
    case 'weldcommerce':
      menuItems = commerceItems.adjust(staticItems);
      break;
    case 'weldstash':
      menuItems = stashItems.adjust(staticItems);
      break;
    case 'welddata':
      menuItems = [...staticItems, ...welddataItems.menuGroups];
      break;
    case 'weldmail':
      menuItems = mailItems.menuGroups;
      break;
    case 'weldflow':
      menuItems = projectsItems.menuGroups;
      break;
    case 'welddesk':
      // The inbox views differ only by `?assignee=`.
      menuItems = welddeskItems.adjust(staticItems);
      break;
    case 'weldchat':
      menuItems = weldchatItems.menuGroups;
      break;
    case 'weldcalendar':
      menuItems = [...staticItems, ...calendarItems.menuGroups];
      break;
    case 'home':
      menuItems = homeItems.menuGroups;
      break;
    case 'agents':
      menuItems = agentsItems.menuGroups;
      break;
    case 'weldconnect':
      menuItems = weldconnectItems.menuGroups;
      break;
    case 'weldknow':
      menuItems = weldknowItems.menuGroups;
      break;
    case 'weldbooks':
      // Tax item gated + labelled by the entity's jurisdiction.
      // Entity switcher on top: every WeldBooks screen is scoped to it.
      menuItems = [{ group: '', items: [], customContent: <EntitySwitcher /> }, ...weldbooksItems.adjust(staticItems)];
      break;
    case 'weldhr':
      // My HR on top for whoever has it, collapsible next to the team view.
      // The legal-entity switcher sits on top once the workspace has an entity WeldHR is enabled for.
      menuItems = hrEntity.hasEntities
        ? [{ group: '', items: [], customContent: <WeldhrEntitySwitcher />, sticky: true }, ...weldhrItems.adjust(staticItems)]
        : weldhrItems.adjust(staticItems);
      break;
    case 'weldmeet':
      // A meeting is under Upcoming or History, not "New meeting".
      menuItems = weldmeetItems.adjust(staticItems);
      break;
    case 'weldmerge':
      // Security follows the weldmerge-security flag.
      menuItems = weldmergeItems.adjust(staticItems);
      break;
    case 'weldinsights':
      // The saved reports under the static entries.
      menuItems = weldinsightsItems.adjust(staticItems);
      break;
    case 'welddocs':
    case 'weldsheets':
    case 'weldboard':
      // WeldDrive's folders under the static entries.
      menuItems = officeItems.adjust(staticItems);
      break;
    case 'weldcall':
      // A call (`/weldcall/{id}`) is opened from History; New call (`/weldcall`) would match it as a child.
      menuItems = markCallHistory(staticItems, pathname);
      break;
    case 'weldpanel':
      // Project switcher on top: every analytics screen reads the chosen project.
      // The report builders (Funnels, Retention, …) are opened from Reports, which stays selected in
      // them; without their own items, Overview (`/weldpanel`) would otherwise match them as children.
      menuItems = [
        { group: '', items: [], customContent: <WeldPanelProjectSwitcher /> },
        ...staticItems.map((group) => ({
          ...group,
          items: group.items.map((item) => {
            if (!isAnalysisPath(pathname)) return item;
            if (item.href === '/weldpanel/reports') return { ...item, isActive: true };
            if (item.href === '/weldpanel') return { ...item, isActive: false };
            return item;
          }),
        })),
      ];
      // Usage against the plan's allowance, from 80%, for people who manage WeldPanel.
      extraProps = { bottomContent: <WeldPanelSidebarUsage /> };
      break;
    case 'settings':
      // Translated title + back button replace the module brand.
      menuItems = settingsItems.menuGroups;
      extraProps = settingsItems.sidebarProps;
      break;
    default:
      menuItems = staticItems;
  }

  // Permission filtering: remove items the user lacks access to, then drop empty groups.
  // Owner always passes. Items without a `permission` field always show.
  // Groups with `customContent` are passed through as-is (they manage their own rendering).
  const visibleMenuItems: MenuGroupProps[] = menuItems
    .map((group) => {
      if (group.customContent) return group;
      // Edition flags (4.F3): a module's menu may link into one this deployment doesn't serve.
      const visibleItems = group.items.filter(
        (item) =>
          menuPermissionAllows(item.permission, (permission) => isOwner || can(permission)) &&
          isRouteOffered(item.href),
      );
      return { ...group, items: visibleItems };
    })
    .filter(
      (group) =>
        group.customContent !== undefined ||
        group.items.length > 0 ||
        group.keepWhenEmpty ||
        // A collapsed group's `items` is the peek subset (often empty), but
        // the user has explicitly asked to keep its header visible — don't
        // drop it as if it had nothing in it.
        group.collapsed,
    );

  // Workspace switching (shared across all modules)
  const handleWorkspaceSwitch = (id: string) => Promise.resolve(switchWorkspace(id));
  const handleWorkspaceCreate = () => setShowCreateDialog(true);

  return (
    <>
      <AppSidebarLayout
        appName={config.appName}
        appIcon={config.appIcon}
        appLogo={config.appLogo}
        appBeta={moduleKey ? (betaAppCodes?.has(resolveAppCode(moduleKey)) ?? false) : false}
        menuItems={visibleMenuItems}
        user={user}
        currentWorkspace={currentWorkspace}
        workspaces={workspaces}
        onWorkspaceSwitch={handleWorkspaceSwitch}
        onWorkspaceCreate={handleWorkspaceCreate}
        hideScrollbar={moduleKey !== 'weldchat'}
        {...extraProps}
      />
      {/* Module-specific dialogs */}
      {moduleKey === 'weldcrm' && crmItems.dialogs}
      {moduleKey === 'welddata' && welddataItems.dialogs}
      {moduleKey === 'weldmail' && mailItems.dialogs}
      {moduleKey === 'weldflow' && projectsItems.dialogs}
      {moduleKey === 'weldchat' && weldchatItems.dialogs}
      {moduleKey === 'weldcalendar' && calendarItems.dialogs}
      {moduleKey === 'home' && homeItems.dialogs}
      {moduleKey === 'weldknow' && weldknowItems.dialogs}
      {officeItems.dialogs}
      <CreateWorkspaceDialog open={showCreateDialog} onOpenChange={setShowCreateDialog} />
    </>
  );
}
