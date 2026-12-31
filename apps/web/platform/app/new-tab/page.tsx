import { useEffect, useMemo, useState } from 'react';
import { AppWindow, RotateCcw } from 'lucide-react';
import { SidebarAppIcon } from '@/components/app-sidebar-client';
import { BreadcrumbHeader } from '@/components/breadcrumb-header';
import { ModuleContent } from '@/components/layout/module-content';
import { useSidebarAppOrder } from '@/hooks/queries/use-ui-preference';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { orderRailApps, railAppHref } from '@/lib/apps/rail-apps';
import { getDesktop } from '@/lib/desktop';
import { isModuleOffered } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import type { DesktopClosedTab } from '@/types/weldsuite-desktop';
import { NewTabSkeleton } from './skeletons';

/** An app's logo stands on a tile, as in the App Store. The tile answers to the pointer and the keyboard for the whole link. */
const APP_TILE =
  'flex size-14 items-center justify-center rounded-2xl border border-border bg-card shadow-xs transition-colors group-hover:border-foreground/20 group-hover:bg-accent group-focus-visible:border-ring group-focus-visible:ring-[3px] group-focus-visible:ring-ring/50 [&>*]:scale-110';

/** What a new tab of the desktop app opens: the apps and the tabs closed last. */
export default function NewTabPage() {
  const { t } = useI18n();
  const { data: installedApps } = useInstalledApps();
  const { order } = useSidebarAppOrder();
  const agentName = t.navigation.aiAgents;
  const apps = useMemo(
    () => orderRailApps(installedApps ?? [], order, { offered: isModuleOffered('agent'), name: agentName }),
    [installedApps, order, agentName],
  );
  const strings = t.platformShell.desktop;

  if (!installedApps) return <NewTabSkeleton />;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-background">
      <BreadcrumbHeader segments={[{ label: strings.newTab }]} hideSearch />
      <ModuleContent className="overflow-auto">
        <div className="mx-auto w-full max-w-2xl px-6 pt-14 pb-8">
          <ul aria-label={strings.openApp} className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-x-1 gap-y-2">
            {apps.map((app) => (
              <li key={app.id}>
                <Link
                  href={railAppHref(app.appCode, app.appType)}
                  className="group flex h-full flex-col items-center gap-2 rounded-xl py-1.5 text-center text-[0.8125rem] focus-visible:outline-hidden"
                >
                  <span aria-hidden="true" className={APP_TILE}>
                    <SidebarAppIcon appCode={app.appCode} name="" icon={app.icon} appType={app.appType} />
                  </span>
                  <span className="w-full truncate font-medium">{app.name}</span>
                </Link>
              </li>
            ))}
          </ul>
          <RecentlyClosed />
        </div>
      </ModuleContent>
    </div>
  );
}

function RecentlyClosed() {
  const { t, format } = useI18n();
  const [tabs, setTabs] = useState<DesktopClosedTab[]>([]);
  const strings = t.platformShell.desktop;

  useEffect(() => {
    let current = true;
    getDesktop()?.tabs?.recentlyClosed().then(
      (closed) => {
        if (current) setTabs(closed);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, []);

  if (tabs.length === 0) return null;
  return (
    <section>
      <h2 className="mt-8 mb-2 px-1 text-[0.8125rem] font-medium text-muted-foreground">{strings.recentlyClosed}</h2>
      <ul>
        {tabs.map((tab, index) => (
          <li key={`${index}:${tab.url}`}>
            <button
              type="button"
              aria-label={format(strings.reopen, { title: tab.title })}
              onClick={() => void getDesktop()?.tabs?.reopenClosed(index)}
              className="group flex h-11 w-full items-center gap-3 rounded-xl px-1 text-left text-sm focus-visible:outline-hidden transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card">
                {tab.icon ? <img src={tab.icon} alt="" className="size-4" /> : <AppWindow aria-hidden="true" className="size-4 text-muted-foreground" />}
              </span>
              <span className="min-w-0 flex-1 truncate">{tab.title}</span>
              <RotateCcw aria-hidden="true" className="mr-2 size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
