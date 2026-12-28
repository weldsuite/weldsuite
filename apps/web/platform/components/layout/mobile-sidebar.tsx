
import * as React from 'react';
import { usePathname, useRouter } from '@/lib/router';
import {
  Plus,
  Warehouse,
  ChevronDown,
  Settings,
  ArrowLeftRight,
  LogOut,
  Check,
  RotateCw,
 Box } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@weldsuite/ui/components/sheet';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@weldsuite/ui/components/collapsible';
import { useMobileNav } from '@/contexts/mobile-nav-context';
import { useMenuPathname } from '@/hooks/use-menu-pathname';
import { cn } from '@/lib/utils';
import type { InstalledApp } from '@/lib/api/apps';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { useOrganization, useOrganizationList, useAuth } from '@/lib/auth';
import { useSettings } from '@/providers/settings-provider';
import { useAppRailBadges } from '@/hooks/use-sidebar-badges';
import { useBetaAppCodes, useCanManageApps } from '@/hooks/queries/use-settings-queries';
import { RailIconCorner } from '@/components/layout/app-rail-badge';
import { CountBadge } from '@weldsuite/ui/components/count-badge';
import { useTheme } from '@/hooks/use-theme';
import { getAppLogo, getAppLucideIcon, getAppSidebarIconClass } from '@/lib/apps/app-registry';
import { CalendarLogoIcon } from '@/components/calendar-logo-icon';
import { Button } from '@weldsuite/ui/components/button';
import { PartnerPortalMobileEntry } from '@/components/partner/partner-portal-link';
import { LucideDynamicIcon } from '@weldsuite/ui/components/lucide-dynamic-icon';
import { UserAppIcon } from '@/components/apps/user-app-icon';
import { ColoredSquareIcon } from '@/components/layout/colored-square-icon';
import { isModuleOffered } from '@/lib/edition';
import { orderRailApps, railAppHref } from '@/lib/apps/rail-apps';
import { useSidebarAppOrder } from '@/hooks/queries/use-ui-preference';

const iconMap: Record<string, React.ReactNode> = {
  wms: <Warehouse className="h-5 w-5" />,
};

interface MobileSidebarProps {
  installedApps: InstalledApp[];
  /** Set when the installed apps could not be loaded: tries again. */
  onRetryApps?: () => void;
}

interface RailIconProps {
  appCode: string;
  name: string;
  icon?: string;
  appType?: 'system' | 'user' | 'object';
}

function BoxRailFallback() {
  return <Box className="h-6 w-6" />;
}

function RailAppIcon({ appCode, name, icon, appType }: Readonly<RailIconProps>) {
  if (appType === 'object') {
    return (
      <LucideDynamicIcon
        name={icon ?? 'Box'}
        className="h-6 w-6"
        fallback={<BoxRailFallback />}
      />
    );
  }
  if (appType === 'user') {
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
        width={48}
        height={48}
        className={getAppSidebarIconClass(appCode) || 'h-6 w-6'}
      />
    );
  }
  const fallback = iconMap[appCode];
  if (fallback) return <>{fallback}</>;
  const Icon = getAppLucideIcon(appCode);
  return <Icon className="h-6 w-6" />;
}

export function MobileSidebar({ installedApps, onRetryApps }: Readonly<MobileSidebarProps>) {
  const pathname = usePathname();
  // Nothing in the module's menu is open on a page that does not exist.
  const menuPathname = useMenuPathname();
  const router = useRouter();
  const { t } = useI18n();
  const st = useTranslations();
  const { isOpen, setIsOpen, moduleMenuItems, moduleInfo } = useMobileNav();
  const { signOut } = useAuth();
  const { organization } = useOrganization();
  const { userMemberships, setActive } = useOrganizationList({ userMemberships: true });
  const { openSettings } = useSettings();
  const getBadgeCount = useAppRailBadges();
  // App Store is owner/admin-only (install/uninstall surface) — hide otherwise.
  const { data: canManageApps } = useCanManageApps();
  const { data: betaAppCodes } = useBetaAppCodes();
  // The desktop rail's apps in its order: WeldAgent (edition flag: needs the
  // agent module) sits among the installed apps wherever the user dragged it.
  const { order: savedAppOrder } = useSidebarAppOrder();
  const agentLabel = t.navigation.aiAgents;
  const railApps = React.useMemo(
    () => orderRailApps(installedApps, savedAppOrder, { offered: isModuleOffered('agent'), name: agentLabel }),
    [installedApps, agentLabel, savedAppOrder],
  );
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';
  const [showWorkspaces, setShowWorkspaces] = React.useState(false);
  const activeAppRef = React.useRef<HTMLButtonElement>(null);
  const activeItemRef = React.useRef<HTMLButtonElement>(null);

  // Scroll the active app icon and the open page's menu item into view when the menu opens
  React.useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        activeAppRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
        activeItemRef.current?.scrollIntoView({ block: 'center', behavior: 'instant' });
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [isOpen]);

  const workspaces = userMemberships?.data?.map((m) => ({
    id: m.organization.id,
    name: m.organization.name,
  })) || [];

  const isAppActive = (path: string) => {
    if (path === '/') {
      return pathname === '/';
    }
    return pathname.startsWith(path);
  };

  const isMenuItemActive = (href: string) => {
    const allMenuItems = moduleMenuItems.flatMap((g) => g.items);
    const isExactMatch = menuPathname === href;
    const isChildRoute =
      menuPathname.startsWith(href + '/') &&
      !allMenuItems.some(
        (otherItem) =>
          otherItem.href !== href &&
          otherItem.href.length > href.length &&
          (menuPathname === otherItem.href || menuPathname.startsWith(otherItem.href + '/'))
      );
    return isExactMatch || isChildRoute;
  };

  const handleAppClick = (_appCode: string, path: string) => {
    setIsOpen(false);
    router.push(path);
  };

  const handleMenuItemClick = (href: string) => {
    setIsOpen(false);
    router.push(href);
  };

  const renderRailButton = (params: {
    isActive: boolean;
    onClick: () => void;
    title: string;
    children: React.ReactNode;
    badgeCount?: number;
    showBeta?: boolean;
    refIfActive?: boolean;
    grayscaleWhenInactive?: boolean;
    dashedBorder?: boolean;
  }) => {
    const {
      isActive,
      onClick,
      title,
      children,
      badgeCount,
      showBeta,
      refIfActive,
      grayscaleWhenInactive = true,
      dashedBorder,
    } = params;
    return (
      <Button
        variant="ghost"
        ref={refIfActive && isActive ? activeAppRef : undefined}
        onClick={onClick}
        title={title}
        className={cn(
          'group relative h-12 w-12 p-0 [&_svg]:!size-6 flex items-center justify-center rounded-lg transition-colors flex-shrink-0 overflow-visible',
          'hover:bg-accent hover:text-accent-foreground',
          isActive && 'bg-gray-200/60 dark:bg-accent/60',
          dashedBorder && 'border border-dashed border-gray-300 dark:border-border'
        )}
      >
        <span
          className={cn(
            'shrink-0 transition-all',
            grayscaleWhenInactive && !isActive && 'grayscale opacity-60'
          )}
        >
          {children}
        </span>
        <RailIconCorner badgeCount={badgeCount} showBeta={showBeta} />
      </Button>
    );
  };

  let moduleHeader: React.ReactNode;
  if (moduleInfo?.logo && (isDark ? moduleInfo.logo.textDark : moduleInfo.logo.textLight)) {
    moduleHeader = (
      <img
        src={isDark ? moduleInfo.logo.textDark : moduleInfo.logo.textLight}
        alt={moduleInfo.name}
        width={320}
        height={80}
        className={moduleInfo.logo.textClassName || 'h-auto w-[140px]'}
      />
    );
  } else if (moduleInfo) {
    moduleHeader = (
      <>
        {moduleInfo.logo ? (
          <img
            src={isDark ? moduleInfo.logo.iconDark : moduleInfo.logo.iconLight}
            alt={moduleInfo.name}
            width={48}
            height={48}
            className={moduleInfo.logo.iconClassName || 'h-5 w-5 shrink-0 object-contain'}
          />
        ) : (
          <moduleInfo.icon className="h-5 w-5 shrink-0" />
        )}
        <span className="text-base font-semibold truncate">{moduleInfo.name}</span>
      </>
    );
  } else {
    moduleHeader = <span className="text-base font-semibold">WeldSuite</span>;
  }

  return (
    <Sheet open={isOpen} onOpenChange={setIsOpen}>
      <SheetContent
        side="left"
        hideClose
        className="w-[336px] max-w-[92vw] p-0 gap-0 flex flex-row z-[100] overflow-hidden"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{st('sweep.shared.navigation')}</SheetTitle>
          <SheetDescription>{st('sweep.shared.mainNavigationMenu')}</SheetDescription>
        </SheetHeader>

        {/* Left: Mini App Rail (vertical) */}
        <div className="w-16 shrink-0 border-r bg-background flex flex-col items-center py-[7px] gap-2 overflow-y-auto overflow-x-visible scrollbar-hide">
          {/* Home */}
          {renderRailButton({
            isActive: isAppActive('/'),
            onClick: () => handleAppClick('home', '/'),
            title: t.navigation.home,
            refIfActive: true,
            children: (
              <img
                src="/assets/images/weldsuite/logo-light.png"
                alt="WeldSuite"
                width={48}
                height={48}
                className="h-6 w-6"
              />
            ),
          })}

          {onRetryApps && renderRailButton({
            isActive: false,
            onClick: onRetryApps,
            title: `${t.common.appsLoadFailed} ${t.common.actions.retry}`,
            grayscaleWhenInactive: false,
            children: <RotateCw className="h-5 w-5 text-destructive" />,
          })}

          {/* Installed Apps, WeldAgent included */}
          {railApps.map((app) => {
            const appPath = railAppHref(app.appCode, app.appType);
            const showBeta = betaAppCodes?.has(app.appCode) ?? false;
            return (
              <React.Fragment key={app.id}>
                {renderRailButton({
                  isActive: isAppActive(appPath),
                  onClick: () => handleAppClick(app.appCode, appPath),
                  title: app.name,
                  refIfActive: true,
                  badgeCount: getBadgeCount(app.appCode),
                  showBeta,
                  children: <RailAppIcon appCode={app.appCode} name={app.name} icon={app.icon} appType={app.appType} />,
                })}
              </React.Fragment>
            );
          })}

          <div className="flex-1" />

          {/* App Store — only for users who can manage apps */}
          {canManageApps && renderRailButton({
            isActive: isAppActive('/appstore'),
            onClick: () => handleAppClick('appstore', '/appstore'),
            title: t.navigation.appStore,
            refIfActive: true,
            grayscaleWhenInactive: false,
            dashedBorder: true,
            children: <Plus className="h-5 w-5" />,
          })}
        </div>

        {/* Right: Active App Header + Menu Items + Footer */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Active app header (logo + name) — mirrors desktop top-of-sidebar */}
          <div className="h-14 px-4 border-b flex items-center gap-2">
            {moduleHeader}
          </div>

          {/* Module Menu Items */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
            <div className="p-2 space-y-4">
              {moduleMenuItems.map((group, groupIndex) => (
                <div key={group.groupKey ?? `${group.group}:${groupIndex}`}>
                  {group.group && (
                    <h3 className="mb-2 px-2 text-xs font-medium text-muted-foreground uppercase tracking-wider">
                      {group.group}
                    </h3>
                  )}
                  {/* customContent intentionally not rendered — see original comment about
                      SidebarMenuButton requiring SidebarProvider, which MobileSidebar lacks. */}
                  {group.items.length === 0 && group.onAdd && (
                    <Button
                      variant="ghost"
                      onClick={() => { setIsOpen(false); group.onAdd!(); }}
                      className="flex items-center justify-center gap-2 w-full px-3 py-2 text-xs text-muted-foreground hover:text-foreground border border-dashed border-gray-300 dark:border-border hover:border-gray-400 dark:hover:border-gray-500 rounded-md transition-colors"
                    >
                      <Plus className="h-4 w-4" />
                      <span>
                        {group.addLabel ??
                          st('sweep.shared.addItem', {
                            item: group.group?.toLowerCase().replace(/s$/, '') ?? '',
                          })}
                      </span>
                    </Button>
                  )}
                  <nav className="space-y-1">
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      // An item's own `isActive` wins, as on desktop (e.g. a
                      // favorite that duplicates a page further down).
                      const isActive = item.isActive ?? isMenuItemActive(item.href);
                      const hasSubItems = item.subItems && item.subItems.length > 0;

                      if (hasSubItems) {
                        return (
                          <Collapsible key={item.href} defaultOpen>
                            <div className="space-y-1">
                              <CollapsibleTrigger className="w-full">
                                <div
                                  className={cn(
                                    'flex items-center justify-between gap-2 rounded-md px-3 py-2 text-sm transition-colors',
                                    'hover:bg-accent hover:text-accent-foreground'
                                  )}
                                >
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    {Icon && (
                                      item.iconStyle === 'colored-square' ? (
                                        <ColoredSquareIcon icon={Icon} color={item.iconColor} />
                                      ) : (
                                        <Icon className="h-4 w-4 shrink-0" />
                                      )
                                    )}
                                    <span className="truncate min-w-0">{item.title}</span>
                                  </div>
                                  <ChevronDown className="h-4 w-4 shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-180" />
                                </div>
                              </CollapsibleTrigger>
                              <CollapsibleContent>
                                <div className="ml-6 space-y-1 border-l pl-3">
                                  {item.subItems?.map((subItem) => {
                                    const isSubActive = pathname === subItem.href;
                                    return (
                                      <Button
                                        key={subItem.href}
                                        variant="ghost"
                                        onClick={() => handleMenuItemClick(subItem.href)}
                                        className={cn(
                                          'w-full flex items-center rounded-md px-3 py-2 text-sm transition-colors text-left',
                                          'hover:bg-accent hover:text-accent-foreground',
                                          isSubActive && 'bg-accent text-accent-foreground font-medium'
                                        )}
                                      >
                                        <span className="truncate min-w-0 flex-1">{subItem.title}</span>
                                      </Button>
                                    );
                                  })}
                                </div>
                              </CollapsibleContent>
                            </div>
                          </Collapsible>
                        );
                      }

                      return (
                        <Button
                          key={item.href}
                          ref={isActive ? activeItemRef : undefined}
                          aria-current={isActive ? 'page' : undefined}
                          variant="ghost"
                          onClick={() => handleMenuItemClick(item.href)}
                          className={cn(
                            'w-full flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors text-left',
                            'hover:bg-accent hover:text-accent-foreground',
                            isActive && 'bg-accent text-accent-foreground font-medium'
                          )}
                        >
                          {Icon && (
                            item.iconStyle === 'colored-square' ? (
                              <ColoredSquareIcon icon={Icon} color={item.iconColor} />
                            ) : (
                              <Icon className="h-4 w-4 shrink-0" />
                            )
                          )}
                          <span className={cn("truncate min-w-0 flex-1", item.bold && "font-semibold")}>{item.title}</span>
                          {item.badge && <CountBadge count={item.badge} />}
                        </Button>
                      );
                    })}
                  </nav>
                </div>
              ))}

              {moduleMenuItems.length === 0 && (
                <p className="text-sm text-muted-foreground px-2">
                  {st('sweep.shared.selectAppToSeeMenu')}
                </p>
              )}
            </div>
          </div>

          {/* Footer Actions */}
          <div className="border-t p-2 space-y-1">
            {/* Workspace Switcher */}
            <Button
              variant="ghost"
              onClick={() => setShowWorkspaces(!showWorkspaces)}
              className="w-full flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors text-left hover:bg-accent hover:text-accent-foreground"
            >
              <ArrowLeftRight className="h-4 w-4" />
              <span className="flex-1 truncate">{organization?.name || st('sweep.shared.workspace')}</span>
              {workspaces.length > 1 && <ChevronDown className={cn("h-4 w-4 transition-transform", showWorkspaces && "rotate-180")} />}
            </Button>
            {showWorkspaces && workspaces.length > 1 && (
              <div className="ml-7 space-y-0.5 pb-1">
                {workspaces.map((ws) => (
                  <Button
                    key={ws.id}
                    variant="ghost"
                    onClick={() => {
                      if (ws.id !== organization?.id) {
                        setActive?.({ organization: ws.id });
                      }
                      setShowWorkspaces(false);
                      setIsOpen(false);
                    }}
                    className={cn(
                      'w-full flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors text-left',
                      'hover:bg-accent hover:text-accent-foreground',
                      ws.id === organization?.id && 'text-foreground font-medium'
                    )}
                  >
                    <span className="flex-1 truncate">{ws.name}</span>
                    {ws.id === organization?.id && <Check className="h-3.5 w-3.5 text-primary" />}
                  </Button>
                ))}
              </div>
            )}

            {/* Partner portal: resellers only (renders nothing for everyone else) */}
            <PartnerPortalMobileEntry onNavigate={() => setIsOpen(false)} />

            {/* Settings */}
            <Button
              variant="ghost"
              onClick={() => { setIsOpen(false); openSettings(); }}
              className="w-full flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors text-left hover:bg-accent hover:text-accent-foreground"
            >
              <Settings className="h-4 w-4" />
              <span>{st('sweep.shared.settings')}</span>
            </Button>

            {/* Sign Out */}
            <Button
              variant="ghost"
              onClick={() => { setIsOpen(false); signOut({ redirectUrl: '/auth/login' }); }}
              className="w-full flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors text-left hover:bg-accent hover:text-accent-foreground text-red-600 dark:text-red-400"
            >
              <LogOut className="h-4 w-4" />
              <span>{st('sweep.shared.signOut')}</span>
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
