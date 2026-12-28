import * as React from 'react';
import { usePathname, useRouter } from '@/lib/router';
import { BreadcrumbHeader } from '@/components/breadcrumb-header';
import { ModuleContent } from '@/components/layout/module-content';
import { FloatingSaveBarDock, FloatingSaveBarProvider } from '@weldsuite/ui/components/floating-save-bar';
import { useI18n } from '@/lib/i18n/provider';
import { isBusinessSettingsPath } from '@/lib/personal-settings';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { buildBreadcrumbSegments } from './breadcrumbs';
import { SettingsPageNameProvider, useSettingsPageNameState } from './page-name';
import { DESK_SETTINGS_GRID_CLASS, getContentWrapperClassName } from './content-wrapper';

/**
 * The save bar's dock: the page's column, so a page's `FloatingSaveBar` lines
 * up with its content.
 */
function getSaveBarDockClassName(pathname: string): string {
  // WeldDesk's settings: the bar under the page, in the same grid as the
  // page and its column of pages (app/settings/apps/welddesk/layout.tsx). Not
  // the widget editor.
  if (/^\/settings\/apps\/welddesk(\/[^/]+)?$/.test(pathname)) {
    return `w-full min-w-0 max-w-[715px] mx-auto px-4 md:px-6 xl:max-w-none xl:px-0 ${DESK_SETTINGS_GRID_CLASS} xl:[&>*]:col-start-2 xl:[&>*]:mx-6`;
  }
  const wrapper = getContentWrapperClassName(pathname);
  if (wrapper.includes('max-w-5xl')) return 'w-full min-w-0 max-w-5xl mx-auto px-4 md:px-6';
  if (wrapper.includes('max-w-[715px]')) return 'w-full min-w-0 max-w-[715px] mx-auto px-4 md:px-6';
  return 'w-full min-w-0 px-4 md:px-6';
}

/**
 * Width of the open member drawer (`TeamMemberDetailsPanel`), which announces
 * itself with a `member-detail-panel` `{ isOpen, width }` event. The drawer is
 * fixed-position, so without this the page would sit underneath it instead of
 * shrinking beside it the way it does for an in-flow object panel.
 */
function useMemberPanelWidth(): number {
  const [width, setWidth] = React.useState(0);
  // Layout effect: the drawer announces itself from a passive effect, and a
  // drawer that opens in the same commit as this layout (a `?member=` deep
  // link with cached members) would otherwise fire before we listen.
  React.useLayoutEffect(() => {
    const handler = (e: Event) => {
      const { isOpen, width: panelWidth } = (e as CustomEvent<{ isOpen: boolean; width: number }>).detail;
      setWidth(isOpen ? panelWidth : 0);
    };
    window.addEventListener('member-detail-panel', handler);
    return () => window.removeEventListener('member-detail-panel', handler);
  }, []);
  return width;
}

/**
 * Settings layout: breadcrumb header + content. The settings menu (with its
 * back button) is the unified module sidebar that PlatformShell renders for
 * every module, see `useSettingsSidebarItems`.
 */
export function SettingsLayoutClient({ children }: Readonly<{ children: React.ReactNode }>) {
  const { t } = useI18n();
  const ts = t.settings;
  const pathname = usePathname();

  const router = useRouter();
  const { isPersonal } = usePersonalWorkspace();
  // A company page opened by its URL in a private person's workspace.
  const isLeftOut = isPersonal && isBusinessSettingsPath(pathname);
  React.useEffect(() => {
    if (isLeftOut) router.replace('/settings');
  }, [isLeftOut, router]);

  // The same pages under the titles the menu gives them.
  const menu = isPersonal
    ? { ...ts.menu, teamMembers: ts.menu.members, businessSettings: ts.menu.workspaceDetails }
    : ts.menu;
  const { pageLabels, setPage } = useSettingsPageNameState(pathname);
  const segments = buildBreadcrumbSegments(pathname, ts.title, menu, {
    ...pageLabels,
    '/settings/roles': ts.roles.title,
    '/settings/feedback': ts.feedback.title,
    '/settings/apps/welddesk/chat-widget': ts.welddesk.chatWidgetTitle,
    '/settings/apps/welddesk/email': ts.welddesk.emailTitle,
    '/settings/apps/welddesk/phone': ts.welddesk.phoneTitle,
    '/settings/apps/welddesk/help-center': ts.welddesk.helpCenterTitle,
    '/settings/apps/welddesk/voice-agents': ts.welddesk.voiceAgentsTitle,
    '/settings/apps/welddesk/ticket-types': ts.welddesk.ticketTypesTitle,
    '/settings/apps/welddesk/teams': t.helpdesk.teamsSettings.title,
    '/settings/apps/welddesk/routing': t.helpdesk.routing.title,
    '/settings/apps/welddesk/assignment': ts.welddesk.assignmentTitle,
    '/settings/apps/welddesk/sla-policies': ts.welddesk.slaPoliciesTitle,
    '/settings/apps/welddesk/business-hours': ts.welddesk.businessHoursTitle,
    '/settings/apps/welddesk/priority-matrix': ts.welddesk.priorityMatrixTitle,
    '/settings/apps/welddesk/asset-register': t.helpdesk.assets.settingsTitle,
    '/settings/apps/welddesk/bi-connector': t.deskBi.title,
    '/settings/apps/weldbooks/payment-runs': t.weldbooksUs.settingsPage.tabs.paymentRuns,
  });
  const memberPanelWidth = useMemberPanelWidth();

  // One scroll area serves every settings page: each page opens at its top, not
  // where the previous one was scrolled to.
  const pageRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const scrollArea = pageRef.current?.closest('[data-module-content]');
    if (scrollArea) scrollArea.scrollTop = 0;
  }, [pathname]);

  return (
    <FloatingSaveBarProvider>
    <div className="flex-1 flex flex-col min-h-0 h-full overflow-hidden">
      <BreadcrumbHeader
        segments={segments}
        showBackButton={false}
        moduleKey="settings"
      />
      <ModuleContent
        className="overflow-y-auto"
        aside={
          // Keeps the drawer's column free. Below md the drawer covers the
          // whole screen, so there is nothing to make room for.
          memberPanelWidth > 0 ? (
            <div aria-hidden className="hidden md:block shrink-0" style={{ width: memberPanelWidth }} />
          ) : undefined
        }
      >
        <div ref={pageRef} className={getContentWrapperClassName(pathname)}>
          <SettingsPageNameProvider value={setPage}>{isLeftOut ? null : children}</SettingsPageNameProvider>
        </div>
        {/* A page's FloatingSaveBar shows here, at the bottom of the screen. */}
        <FloatingSaveBarDock className={getSaveBarDockClassName(pathname)} />
      </ModuleContent>
    </div>
    </FloatingSaveBarProvider>
  );
}
