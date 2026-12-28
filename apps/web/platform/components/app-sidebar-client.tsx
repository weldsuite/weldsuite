import * as React from 'react';
import { useState, useEffect, useRef, useMemo } from 'react';
import { Link, usePathname, useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { Plus, Box, RotateCw } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { GlideIndicator } from '@weldsuite/ui/components/glide-indicator';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { useI18n } from '@/lib/i18n/provider';
import type { InstalledApp } from '@/lib/api/apps';
import { useSidebarAppOrder } from '@/hooks/queries/use-ui-preference';
import { useAppPrefetch } from '@/hooks/use-app-prefetch';
import { preloadWeldApp } from '@/app/weldapps/host/frame-store';
import { useBetaAppCodes, useCanManageApps } from '@/hooks/queries/use-settings-queries';
import { RailIconCorner } from '@/components/layout/app-rail-badge';
import { useAppRailBadges } from '@/hooks/use-sidebar-badges';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
} from '@dnd-kit/core';
import {
  SortableContext,
  verticalListSortingStrategy,
  arrayMove,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { getAppLogo, getAppLucideIcon, getAppSidebarIconClass } from '@/lib/apps/app-registry';
import { applyVisibleOrder, sortByAppOrder } from '@/lib/apps/app-rail-order';
import { CalendarLogoIcon } from '@/components/calendar-logo-icon';
import { publicLink, useWorkspaceHref } from '@/lib/workspace-url-rewrite';
import { getDesktop } from '@/lib/desktop';
import { usePinnedTab } from '@/lib/desktop-chrome';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { UserAppIcon } from '@/components/apps/user-app-icon';
import { isModuleOffered } from '@/lib/edition';
import { WELDAGENT_RAIL_CODE, railAppHref, rememberRailAppCodes, withAgentRailApp } from '@/lib/apps/rail-apps';
import { useScrollEdgeFade } from '@/hooks/use-scroll-edge-fade';
import { usePreviewInstalledAppsOverride } from '@/contexts/preview-installed-apps-context';

// Stable `app-nav-<appCode>` testid for each app's rail icon, keyed by the
// real branded app code (e.g. welddesk, weldcrm) — NOT legacy aliases. The
// e2e suite + AppShellPage target these.
const appNavTestId = (appCode: string) => `app-nav-${appCode}`;

const ObjectIconFallback = () => <Box className="h-6 w-6" />;

/** An app's icon as the rail shows it. */
export function SidebarAppIcon({
  appCode,
  name,
  imgSize = 48,
  icon,
  appType,
}: Readonly<{
  appCode: string;
  name: string;
  imgSize?: number;
  icon?: string;
  appType?: 'system' | 'user' | 'object';
}>) {
  if (appType === 'object') {
    // Custom objects carry a lucide icon name picked in the object builder.
    return (
      <LucideDynamicIcon
        name={icon ?? 'Box'}
        className="h-6 w-6"
        fallback={<ObjectIconFallback />}
      />
    );
  }
  if (appType === 'user') {
    // WeldApps aren't in APP_REGISTRY (that's first-party apps only): the
    // image the app ships or the Lucide icon it names, else a puzzle piece.
    // The rail link carries the app's name.
    return <UserAppIcon icon={icon} />;
  }
  if (appCode === 'weldcalendar') {
    return <CalendarLogoIcon className={getAppSidebarIconClass(appCode) || 'h-6 w-6'} />;
  }
  const logoPath = getAppLogo(appCode, 'light');
  if (logoPath) {
    return (
      <img
        src={logoPath}
        alt={name}
        width={imgSize}
        height={imgSize}
        className={getAppSidebarIconClass(appCode) || 'h-6 w-6'}
      />
    );
  }
  const Icon = getAppLucideIcon(appCode);
  return <Icon className="h-6 w-6" />;
}

/** The open app's highlight; it glides along the rail to the next app. */
function RailActiveMark({ isHomePage }: Readonly<{ isHomePage?: boolean }>) {
  return (
    <GlideIndicator
      className={cn('absolute inset-0 -z-10 rounded-lg', isHomePage ? 'bg-white/15' : 'bg-gray-200/60 dark:bg-accent/60')}
    />
  );
}

interface SortableAppItemProps {
  app: InstalledApp;
  href: string;
  icon: React.ReactNode;
  isActive: boolean;
  onClick: (e: React.MouseEvent<HTMLAnchorElement>) => void;
  onHover?: () => void;
  onHoverEnd?: () => void;
  isHomePage?: boolean;
  showBeta?: boolean;
  badgeCount?: number;
}

function SortableAppItem({ app, href, icon, isActive, onClick, onHover, onHoverEnd, isHomePage, showBeta, badgeCount }: Readonly<SortableAppItemProps>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: app.appCode
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <a
          ref={setNodeRef}
          href={href}
          data-testid={appNavTestId(app.appCode)}
          style={style}
          {...attributes}
          {...listeners}
          // dnd-kit stamps role="button" on the node; the rail item navigates, so it stays a link.
          role={undefined}
          aria-label={app.name}
          aria-current={isActive ? 'page' : undefined}
          onClick={onClick}
          onMouseEnter={onHover}
          onMouseLeave={onHoverEnd}
          onFocus={onHover}
          className={cn(
            'group relative h-11.5 w-11.5 shrink-0 scroll-my-6 flex items-center justify-center rounded-lg transition-colors cursor-grab overflow-visible',
            isHomePage
              ? 'text-white/70 hover:text-white hover:bg-white/10'
              : 'hover:bg-accent hover:text-accent-foreground',
            isActive && isHomePage && 'text-white',
            isDragging && 'opacity-50 cursor-grabbing z-50'
          )}
        >
          {isActive && !isDragging && <RailActiveMark isHomePage={isHomePage} />}
          <span className={cn('transition-all', !isActive && 'grayscale opacity-60 group-hover:grayscale-0 group-hover:opacity-100')}>
            {icon}
          </span>
          <RailIconCorner badgeCount={badgeCount} showBeta={showBeta} />
        </a>
      </TooltipTrigger>
      <TooltipContent side="right">
        <p>{app.name}</p>
      </TooltipContent>
    </Tooltip>
  );
}

interface AppSidebarClientProps {
  installedApps: InstalledApp[];
  /** The installed apps have loaded (not the empty list shown while they load). */
  appsLoaded?: boolean;
  /** Set when the installed apps could not be loaded: tries again. */
  onRetryApps?: () => void;
}

export function AppSidebarClient({ installedApps, appsLoaded = false, onRetryApps }: Readonly<AppSidebarClientProps>) {
  const pathname = usePathname();
  const router = useRouter();
  // Plain <a> tags (dnd-kit needs the node) are outside the router's rewrite.
  const workspaceHref = useWorkspaceHref();
  const { t } = useI18n();
  // The user's saved rail order (per workspace). Usually cached already; when
  // it arrives after the first render, the effect below applies it once.
  const { order: savedAppOrder, setOrder: saveAppOrder, isFromServer: savedOrderFromServer } = useSidebarAppOrder();
  const savedOrderAppliedRef = useRef(savedAppOrder !== null);
  // The help-docs preview shells show made-up apps: never save their order.
  const isPreview = usePreviewInstalledAppsOverride() !== null;
  const { prefetch: prefetchApp, cancel: cancelPrefetch } = useAppPrefetch();
  // App Store is an install/uninstall surface — only owners/admins can manage
  // apps, so hide the rail button entirely for everyone else.
  const { data: canManageApps } = useCanManageApps();
  const { data: betaAppCodes } = useBetaAppCodes();
  const badgeCountFor = useAppRailBadges();
  const pinnedTab = usePinnedTab();

  // Track if component is mounted (client-side only)
  const [mounted, setMounted] = useState(false);

  // The installed apps plus WeldAgent (edition flag: needs the agent module),
  // which starts after the installed apps and then keeps its slot like one.
  const agentLabel = t.navigation.aiAgents;
  const agentOffered = isModuleOffered('agent');
  const railApps = useMemo(
    () => withAgentRailApp(installedApps, { offered: agentOffered, name: agentLabel }),
    [installedApps, agentOffered, agentLabel],
  );

  // Every app code the user has had in the rail, uninstalled ones included, so
  // a reinstalled app returns to its old slot rather than the bottom.
  const [initialKnownOrder] = useState(() =>
    rememberRailAppCodes(savedAppOrder ?? [], installedApps, agentOffered)
  );
  const knownOrderRef = useRef<string[]>(initialKnownOrder);

  const [orderedApps, setOrderedApps] = useState<InstalledApp[]>(() =>
    sortByAppOrder(railApps, initialKnownOrder)
  );
  const [activeApp, setActiveApp] = useState<InstalledApp | null>(null);

  // Set mounted on client-side to avoid hydration mismatch with DnD IDs
  useEffect(() => {
    setMounted(true);
  }, []);

  // Fades out the app list's edges that have apps scrolled out of view.
  const appsScrollRef = useScrollEdgeFade<HTMLDivElement>();

  // The open app may be below the fold: bring its icon into view when it changes
  // (and when the apps arrive), clear of the faded edge.
  const openAppCode = orderedApps.find((app) => pathname.startsWith(railAppHref(app.appCode, app.appType)))?.appCode;
  useEffect(() => {
    if (!mounted || !openAppCode) return;
    appsScrollRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [mounted, openAppCode, appsScrollRef]);

  // Update when the rail's apps change (e.g., new app installed), and once when
  // the saved order loads after the first render.
  useEffect(() => {
    let base = knownOrderRef.current;
    if (savedAppOrder && !savedOrderAppliedRef.current) {
      savedOrderAppliedRef.current = true;
      base = savedAppOrder;
    }
    const known = rememberRailAppCodes(base, installedApps, agentOffered);
    knownOrderRef.current = known;
    setOrderedApps(sortByAppOrder(railApps, known));
  }, [railApps, installedApps, agentOffered, savedAppOrder]);

  // WeldAgent isn't installed, so the server keeps no slot for it: save the
  // order the first time the rail shows it, or every app installed later
  // would push it back to the bottom. Built from the server's copy of the
  // order (the cached one may predate a drag on another device), once the
  // installed apps have loaded.
  const agentSlotSavedRef = useRef(false);
  useEffect(() => {
    if (agentSlotSavedRef.current || isPreview || !agentOffered || !appsLoaded || !savedOrderFromServer) return;
    if (savedAppOrder?.includes(WELDAGENT_RAIL_CODE)) return;
    agentSlotSavedRef.current = true;
    const known = rememberRailAppCodes(savedAppOrder ?? [], installedApps, agentOffered);
    knownOrderRef.current = known;
    setOrderedApps(sortByAppOrder(railApps, known));
    saveAppOrder(known);
  }, [isPreview, agentOffered, appsLoaded, savedOrderFromServer, savedAppOrder, installedApps, railApps, saveAppOrder]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5, // Prevent accidental drags
      },
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    const app = orderedApps.find(a => a.appCode === event.active.id);
    setActiveApp(app || null);
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setActiveApp(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = orderedApps.findIndex(a => a.appCode === active.id);
    const newIndex = orderedApps.findIndex(a => a.appCode === over.id);
    const newOrder = arrayMove(orderedApps, oldIndex, newIndex);

    setOrderedApps(newOrder);
    knownOrderRef.current = applyVisibleOrder(knownOrderRef.current, newOrder.map((a) => a.appCode));
    // The full known order, so uninstalled apps keep their slot across reloads.
    saveAppOrder(knownOrderRef.current);
  };

  const handleAppClick = (path: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    // Let the browser handle modifier-clicks (open in new tab/window) and non-primary buttons
    if (e.defaultPrevented) return;
    if (e.button !== 0) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openFromRail(path);
  };

  /**
   * A pinned tab of the desktop app stays with its app: another one opens in a
   * tab of its own.
   */
  const openFromRail = (path: string) => {
    const tabs = getDesktop()?.tabs;
    if (tabs && pinnedTab && !isActive(path)) void tabs.open(publicLink(path));
    else router.push(path);
  };

  const isActive = (path: string) => {
    if (path === '/') {
      return pathname === '/';
    }
    return pathname.startsWith(path);
  };

  // Home now has its own module sidebar like every other module, so the
  // mini-sidebar uses the standard solid background + visible right border
  // here too. (Previously the home page used a glass variant that bled the
  // background image through, which made the right divider disappear once a
  // real module sidebar was placed next to it.)
  const isHomePage = false;

  return (
    <TooltipProvider>
      <div
        data-testid="app-sidebar"
        className={cn(
        'fixed left-0 top-0 h-full w-15 flex flex-col items-center py-[7px] gap-2 z-40 overflow-visible',
        // Transparent so the shell "chrome" backdrop shows through the rail.
        'bg-transparent'
      )}>
        {/* Home - Fixed, not draggable */}
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href="/"
              data-testid="app-nav-home"
              onClick={handleAppClick('/')}
              className={cn(
                // The logo in the desktop app's title bar is Home there.
                'desktop-windows:hidden',
                'group relative h-11.5 w-11.5 shrink-0 flex items-center justify-center rounded-lg transition-colors',
                isHomePage
                  ? 'text-white/70 hover:text-white hover:bg-white/10'
                  : 'hover:bg-accent hover:text-accent-foreground',
                isActive('/') && (isHomePage ? 'bg-white/15 text-white' : 'bg-gray-200/60 dark:bg-accent/60')
              )}
            >
              <span className={cn('transition-all', !isActive('/') && 'grayscale opacity-60 group-hover:grayscale-0 group-hover:opacity-100')}>
                <img
                  src="/assets/images/weldsuite/logo-light.png"
                  alt="WeldSuite"
                  width={48}
                  height={48}
                  className="h-6 w-6"
                />
              </span>
            </Link>
          </TooltipTrigger>
          <TooltipContent side="right">
            <p>{t.navigation.home}</p>
          </TooltipContent>
        </Tooltip>

        {/* Draggable Apps (WeldAgent included) - scroll on their own when they
            outgrow the rail, so Home stays on top and the App Store stays on
            the bottom. Only render DnD context after mount to avoid hydration
            mismatch. */}
        <div
          ref={appsScrollRef}
          data-testid="app-sidebar-apps"
          data-glide
          className="isolate flex-1 min-h-0 w-full flex flex-col items-center gap-2 py-1 overflow-y-auto overflow-x-hidden app-rail-scroll"
        >
          {onRetryApps && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={onRetryApps}
                  aria-label={`${t.common.appsLoadFailed} ${t.common.actions.retry}`}
                  className="h-11.5 w-11.5 shrink-0 rounded-lg text-destructive hover:text-destructive"
                >
                  <RotateCw className="h-5 w-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">
                <p>{t.common.appsLoadFailed}</p>
                <p>{t.common.actions.retry}</p>
              </TooltipContent>
            </Tooltip>
          )}
          {mounted ? (
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={orderedApps.map(a => a.appCode)}
                strategy={verticalListSortingStrategy}
              >
                {orderedApps.map((app) => {
                  const icon = <SidebarAppIcon appCode={app.appCode} name={app.name} icon={app.icon} appType={app.appType} />;
                  const appPath = railAppHref(app.appCode, app.appType);

                  return (
                    <SortableAppItem
                      key={app.id}
                      app={app}
                      href={workspaceHref(appPath)}
                      icon={icon}
                      isActive={isActive(appPath)}
                      onClick={handleAppClick(appPath)}
                      onHover={() => {
                        // Rail items are plain <a> tags (dnd-kit needs the node
                        // ref), so TanStack's Link-level intent preload never
                        // fires here — warm the route chunk and the app's
                        // landing data ourselves on hover.
                        router.prefetch(appPath);
                        prefetchApp(app.appCode);
                        // WeldApps: start booting the iframe so the click is instant.
                        if (app.appType === 'user') preloadWeldApp(app.appCode);
                      }}
                      onHoverEnd={() => cancelPrefetch(app.appCode)}
                      isHomePage={isHomePage}
                      showBeta={betaAppCodes?.has(app.appCode) ?? false}
                      badgeCount={badgeCountFor(app.appCode)}
                    />
                  );
                })}
              </SortableContext>

              <DragOverlay>
                {activeApp && (
                  <div className="h-11.5 w-11.5 flex items-center justify-center rounded-lg bg-gray-200/60 dark:bg-accent/60 shadow-lg">
                    <SidebarAppIcon appCode={activeApp.appCode} name={activeApp.name} imgSize={56} icon={activeApp.icon} appType={activeApp.appType} />
                  </div>
                )}
              </DragOverlay>
            </DndContext>
          ) : (
            // Static version for SSR/initial render
            <>
              {orderedApps.map((app) => {
                const icon = <SidebarAppIcon appCode={app.appCode} name={app.name} imgSize={56} icon={app.icon} appType={app.appType} />;
                const appPath = railAppHref(app.appCode, app.appType);

                return (
                  <Tooltip key={app.id}>
                    <TooltipTrigger asChild>
                      <Link
                        href={appPath}
                        data-testid={appNavTestId(app.appCode)}
                        aria-label={app.name}
                        onMouseEnter={() => {
                          prefetchApp(app.appCode);
                          if (app.appType === 'user') preloadWeldApp(app.appCode);
                        }}
                        onMouseLeave={() => cancelPrefetch(app.appCode)}
                        onFocus={() => prefetchApp(app.appCode)}
                        className={cn(
                          'group relative h-11.5 w-11.5 shrink-0 flex items-center justify-center rounded-lg transition-colors overflow-visible',
                          isHomePage
                            ? 'text-white/70 hover:text-white hover:bg-white/10'
                            : 'hover:bg-accent hover:text-accent-foreground',
                          isActive(appPath) && (isHomePage ? 'bg-white/15 text-white' : 'bg-gray-200/60 dark:bg-accent/60')
                        )}
                      >
                        <span className={cn('transition-all', !isActive(appPath) && 'grayscale opacity-60 group-hover:grayscale-0 group-hover:opacity-100')}>
                          {icon}
                        </span>
                        <RailIconCorner
                          badgeCount={badgeCountFor(app.appCode)}
                          showBeta={betaAppCodes?.has(app.appCode) ?? false}
                        />
                      </Link>
                    </TooltipTrigger>
                    <TooltipContent side="right">
                      <p>{app.name}</p>
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </>
          )}
        </div>

        {/* App Store - Fixed at bottom. Only shown to users who can manage apps. */}
        {canManageApps ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href="/appstore"
              data-testid="app-nav-appstore"
              onClick={handleAppClick('/appstore')}
              aria-label={t.navigation.appStore}
              className={cn(
                'h-11.5 w-11.5 shrink-0 flex items-center justify-center rounded-md transition-colors border border-dashed',
                isHomePage
                  ? 'text-white/70 hover:text-white hover:bg-white/10 border-white/30'
                  : 'hover:bg-accent hover:text-accent-foreground border-gray-300 dark:border-border',
                isActive('/appstore') && (isHomePage ? 'bg-white/15 text-white' : 'bg-gray-200/60 dark:bg-accent/60')
              )}
            >
              <Plus className="h-5 w-5" />
            </Link>
          </TooltipTrigger>
          <TooltipContent side="right">
            <p>{t.navigation.appStore}</p>
          </TooltipContent>
        </Tooltip>
        ) : null}
      </div>
    </TooltipProvider>
  );
}
