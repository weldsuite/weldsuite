import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { RotateCcw } from 'lucide-react';
import { SidebarAppIcon } from '@/components/app-sidebar-client';
import { BreadcrumbHeader } from '@/components/breadcrumb-header';
import { CommandPaletteTrigger, openCommandPalette } from '@/components/layout/command-palette';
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

/** What a new tab of the desktop app opens: search, the apps, and the tabs closed last. */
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
        <div className="mx-auto w-full max-w-2xl px-6 pt-16 pb-10">
          <SearchField />
          <h2 className="mt-10 mb-2 px-2 text-sm font-medium text-muted-foreground">{strings.openApp}</h2>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] gap-1">
            {apps.map((app) => (
              <li key={app.id}>
                <Link
                  href={railAppHref(app.appCode, app.appType)}
                  className="flex h-full flex-col items-center gap-2.5 rounded-lg px-2 pt-4 pb-3 text-center text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span aria-hidden="true" className="flex h-7 items-center justify-center">
                    <SidebarAppIcon appCode={app.appCode} name="" icon={app.icon} appType={app.appType} />
                  </span>
                  <span className="w-full truncate">{app.name}</span>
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

/** Focused from the start, and typing goes straight on in the command palette. */
function SearchField() {
  const startTyping = (event: KeyboardEvent) => {
    if (event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    openCommandPalette(event.key);
  };
  useEffect(() => {
    document.querySelector<HTMLButtonElement>('[data-new-tab-search] button')?.focus();
  }, []);
  return (
    <div role="presentation" data-new-tab-search onKeyDown={startTyping}>
      <CommandPaletteTrigger className="flex h-11 w-full items-center gap-3 rounded-lg border border-input bg-background px-4 text-sm text-muted-foreground shadow-xs outline-none transition-colors hover:text-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30" />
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
      <h2 className="mt-8 mb-2 px-2 text-sm font-medium text-muted-foreground">{strings.recentlyClosed}</h2>
      <ul>
        {tabs.map((tab, index) => (
          <li key={`${index}:${tab.url}`}>
            <button
              type="button"
              aria-label={format(strings.reopen, { title: tab.title })}
              onClick={() => void getDesktop()?.tabs?.reopenClosed(index)}
              className="group flex h-9 w-full items-center gap-3 rounded-md px-2 text-left text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
            >
              {tab.icon ? <img src={tab.icon} alt="" className="size-4 shrink-0" /> : <span className="size-4 shrink-0" />}
              <span className="min-w-0 flex-1 truncate">{tab.title}</span>
              <RotateCcw aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
