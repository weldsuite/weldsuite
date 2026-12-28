
import { useEffect, useState, Fragment } from 'react';
import { usePageTitle } from '@/hooks/use-page-title';
import { Link } from '@/lib/router';
import { DesktopHistoryButtons } from '@/components/desktop/desktop-history-buttons';
import { SidebarTrigger } from '@weldsuite/ui/components/sidebar';
import { Button } from '@weldsuite/ui/components/button';
import { Bell } from 'lucide-react';
import { useUnifiedNotifications } from '@/contexts/unified-notification-context';
import { useCalendarDrawerOpen } from '@/hooks/use-calendar-drawer-open';
import { useNotificationsPanelOpen } from '@/hooks/use-notifications-panel-open';
import { useSidebarBadges } from '@/hooks/use-sidebar-badges';
import { cn } from '@/lib/utils';
import { useMobileNavOptional } from '@/contexts/mobile-nav-context';
import { useWeldAgentDrawerOpen } from '@/hooks/use-weldagent-drawer-open';
import { useMeetingPanelOpen } from '@/hooks/use-meeting-panel-open';
import { CommandPaletteTrigger } from '@/components/layout/command-palette';
import { useI18n } from '@/lib/i18n/provider';
import { isModuleOffered } from '@/lib/edition';
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@weldsuite/ui/components/breadcrumb';

export interface BreadcrumbSegment {
  label: string;
  href?: string;
}

interface CrumbEntry {
  segment: BreadcrumbSegment;
  key: string;
  isFirst: boolean;
  isLast: boolean;
}

/**
 * Pair each crumb with a content-based React key. A trail can legitimately
 * repeat the same label/href, so an occurrence counter disambiguates repeats.
 */
function buildCrumbEntries(segments: BreadcrumbSegment[]): CrumbEntry[] {
  const seen = new Map<string, number>();
  return segments.map((segment, position) => {
    const base = `${segment.href ?? ''}|${segment.label}`;
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return {
      segment,
      key: `${base}#${occurrence}`,
      isFirst: position === 0,
      isLast: position === segments.length - 1,
    };
  });
}

interface BreadcrumbHeaderProps {
  segments: BreadcrumbSegment[];
  /** Hide the centered command-palette button (rare — most modules want it). */
  hideSearch?: boolean;
  showBackButton?: boolean;
  onBack?: () => void;
  actions?: React.ReactNode;
  onWeldAgentToggle?: (isOpen: boolean) => void;
  onCalendarToggle?: (isOpen: boolean) => void;
  onNotificationsToggle?: (isOpen: boolean) => void;
  weldAgentWidth?: number;
  calendarWidth?: number;
  notificationsWidth?: number;
  initialShowWeldAgent?: boolean;
  disableWeldAgentAnimation?: boolean;
  moduleKey?: string; // Module identifier for WeldAgent context (e.g., 'commerce', 'crm', 'helpdesk')
  calendarOpen?: boolean; // External control for calendar panel visibility
}

/**
 * True when the page body (anything outside the header) renders its own h1.
 * Pages load their content after the header mounts, so this watches the DOM.
 */
function useContentHasH1(trigger: string): boolean {
  const [hasH1, setHasH1] = useState(false);
  useEffect(() => {
    const check = () => {
      const found = Array.from(document.querySelectorAll('h1')).some(
        (h1) => !h1.closest('header[data-slot="breadcrumb-header"]'),
      );
      setHasH1(found);
    };
    check();
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(check);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [trigger]);
  return hasH1;
}

/**
 * A crumb without a link. The last one is the page's main title, so it is the
 * document's h1, unless the page content already renders its own (one h1 per page).
 */
function CurrentCrumb({ label, asHeading }: Readonly<{ label: string; asHeading: boolean }>) {
  if (!asHeading) {
    return <BreadcrumbPage className="truncate max-w-[500px]">{label}</BreadcrumbPage>;
  }
  return (
    <h1 className="min-w-0 text-sm font-normal leading-none">
      <BreadcrumbPage className="block truncate max-w-[500px]">{label}</BreadcrumbPage>
    </h1>
  );
}

export function BreadcrumbHeader({
  segments,
  hideSearch = false,
  actions,
  onWeldAgentToggle,
  onCalendarToggle,
  onNotificationsToggle,
  calendarOpen,
}: Readonly<BreadcrumbHeaderProps>) {
  const { t } = useI18n();
  // Browser tab title from the trail (a page that sets its own title wins).
  usePageTitle(segments.map((segment) => segment.label));
  const lastLabel = segments.at(-1)?.label ?? '';
  const pageHasOwnH1 = useContentHasH1(lastLabel);
  // Edition flags (4.F3): the agent button needs its module.
  const agentOffered = isModuleOffered('agent');
  // WeldAgent open state — read from sessionStorage-backed hook so every BreadcrumbHeader instance
  // is in sync with the global MobileNavProvider, even after navigation between apps.
  const mobileNav = useMobileNavOptional();
  const [showWeldAgent, setShowWeldAgentDirect] = useWeldAgentDrawerOpen();
  const [meetingPanelOpen] = useMeetingPanelOpen();
  // Prefer mobileNav's setShowWeldAgent (it dispatches close-detail-panels). Fall back to direct hook setter.
  const setShowWeldAgent = mobileNav?.setShowWeldAgent ?? setShowWeldAgentDirect;

  // Calendar + notifications drawer state — shared, broadcast-backed hooks so the
  // header buttons and the in-flow `DrawerHost` (which actually renders the
  // drawers) stay in sync. Persisted to sessionStorage so a drawer survives
  // navigation between apps. The header has no calendar button; opening another
  // drawer still closes a calendar drawer left open earlier in the session.
  const [showCalendar, setShowCalendar] = useCalendarDrawerOpen();
  const [showNotifications, setShowNotifications] = useNotificationsPanelOpen();
  const { unreadCount: notificationUnreadCount } = useUnifiedNotifications();
  useSidebarBadges();

  const toggleWeldAgent = () => {
    const newState = !showWeldAgent;
    // Close Tasks drawer and Notifications when opening WeldAgent
    if (newState) {
      // If switching from tasks, notifications, or an in-meeting panel, skip animation
      const switchingFromPanel = showCalendar || showNotifications || meetingPanelOpen;
      mobileNav?.setWeldAgentSkipAnimation(switchingFromPanel);
      if (showCalendar) {
        setShowCalendar(false);
        onCalendarToggle?.(false);
      }
      if (showNotifications) {
        setShowNotifications(false);
        onNotificationsToggle?.(false);
      }
    } else {
      mobileNav?.setWeldAgentSkipAnimation(false);
    }
    setShowWeldAgent(newState);
    if (onWeldAgentToggle) {
      onWeldAgentToggle(newState);
    }
  };

  const toggleNotifications = () => {
    const newState = !showNotifications;
    // Opening notifications closes WeldAgent, the calendar, and any detail panel.
    if (newState) {
      if (showWeldAgent) {
        setShowWeldAgent(false);
        onWeldAgentToggle?.(false);
      }
      if (showCalendar) {
        setShowCalendar(false);
        onCalendarToggle?.(false);
      }
      window.dispatchEvent(new CustomEvent('close-detail-panels'));
    }
    setShowNotifications(newState);
    onNotificationsToggle?.(newState);
  };

  // Close Tasks and Notifications when a detail panel opens (detail panels dispatch 'close-weldagent')
  useEffect(() => {
    const handler = () => {
      if (showCalendar) {
        setShowCalendar(false);
        onCalendarToggle?.(false);
      }
      if (showNotifications) {
        setShowNotifications(false);
        onNotificationsToggle?.(false);
      }
    };
    window.addEventListener('close-weldagent', handler);
    return () => window.removeEventListener('close-weldagent', handler);
  }, [showCalendar, showNotifications, onCalendarToggle, onNotificationsToggle, setShowCalendar, setShowNotifications]);

  // initialShowWeldAgent is now driven by the parent layout via setShowWeldAgent (which routes through the
  // shared hook). No manual sync needed — every consumer of useWeldAgentDrawerOpen receives the same value.

  // Sync showCalendar state with external calendarOpen prop. Intentionally
  // one-way (external prop → internal state): `showCalendar` is deliberately
  // excluded so a user-driven toggle isn't immediately bounced back by a
  // stale `calendarOpen` prop value.
  useEffect(() => {
    if (calendarOpen !== undefined && showCalendar !== calendarOpen) {
      setShowCalendar(calendarOpen);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calendarOpen, setShowCalendar]);

  return (
    <header data-slot="breadcrumb-header" className="@container hidden md:flex h-[var(--app-header-height,60px)] shrink-0 items-center gap-2 transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12 bg-[var(--shell-panel)] border-b border-border relative">
        <div className="flex items-center gap-2 px-4 w-full relative z-10">
          <SidebarTrigger className="-ml-1 hidden md:flex" />
          <DesktopHistoryButtons />
          <div className="ml-px mr-[8px] h-[19px] w-px bg-gray-200/70 dark:bg-secondary/70 hidden md:[button~&]:block shrink-0" />
          {/* Breadcrumb trail. With the search shown: capped on a wide header so it
              doesn't run into the centered search bar (448px wide), and on a
              narrow one it takes the room the buttons and the search (an icon
              there) leave: the steps in between fold away, then the first one
              shortens, and the page's own name last. */}
          {segments.length > 0 && (
            <Breadcrumb className={cn("hidden md:flex min-w-0 overflow-hidden", !hideSearch ? "flex-1 @min-[1400px]:flex-none @min-[1400px]:max-w-[calc(50%-280px)]" : "max-w-[40%]")}>
              <BreadcrumbList className="flex-nowrap overflow-hidden">
                {buildCrumbEntries(segments).map(({ segment, key: crumbKey, isFirst, isLast }) => {
                  // On a narrow header the steps in between fold into "…".
                  const folds = !isFirst && !isLast;
                  return (
                    // Key by href + label + occurrence counter: a crumb trail can
                    // legitimately repeat an href (e.g. home renders "WeldSuite"
                    // and "Home" both linking to "/"), and keying by href alone
                    // then collides → React "two children with the same key" warning.
                    <Fragment key={crumbKey}>
                      {!isFirst && <BreadcrumbSeparator className={cn("shrink-0", folds && "@max-[900px]:hidden")} />}
                      {isLast && segments.length > 2 && (
                        <>
                          <BreadcrumbItem className="shrink-0 @min-[900px]:hidden"><BreadcrumbEllipsis /></BreadcrumbItem>
                          <BreadcrumbSeparator className="shrink-0 @min-[900px]:hidden" />
                        </>
                      )}
                      <BreadcrumbItem
                        className={cn(isLast ? "min-w-0 max-w-[320px] shrink" : "shrink-[8]", folds && "@max-[900px]:hidden")}
                        // Shortens well before the current page does, but always keeps enough to be recognised.
                        style={isLast ? undefined : { minWidth: `${Math.min(segment.label.length, 9)}ch` }}
                      >
                        {isLast || !segment.href ? (
                          <CurrentCrumb label={segment.label} asHeading={isLast && !pageHasOwnH1} />
                        ) : (
                          <BreadcrumbLink asChild className="truncate max-w-[500px]">
                            <Link href={segment.href}>{segment.label}</Link>
                          </BreadcrumbLink>
                        )}
                      </BreadcrumbItem>
                    </Fragment>
                  );
                })}
              </BreadcrumbList>
            </Breadcrumb>
          )}
          {/* Centered over the header when it is wide enough, otherwise in the row
              at a width that follows the header (270px to 448px), or as an icon. */}
          {!hideSearch && (
            <div className="hidden md:block w-9 @min-[900px]:w-[clamp(140px,30cqw,448px)] shrink-0 @min-[1400px]:absolute @min-[1400px]:left-1/2 @min-[1400px]:-translate-x-1/2 @min-[1400px]:w-[448px]">
              <CommandPaletteTrigger />
            </div>
          )}

          {/* Right Actions - hidden on mobile, WeldAgent is in MobileHeader */}
          <div className="ml-auto hidden md:flex shrink-0 items-center gap-2">
            <Button
              onClick={toggleNotifications}
              data-testid="notifications-bell"
              aria-label={t.sweep.shared.notifications}
              variant="outline"
              size="sm"
              className={cn(
                "shadow-none relative",
                showNotifications && "bg-primary text-primary-foreground border-primary hover:bg-primary/90 hover:text-primary-foreground"
              )}
            >
              <Bell className="h-4 w-4" />
              {/* Stays while the panel is open, so the unread state stays visible. */}
              {notificationUnreadCount > 0 && (
                <span
                  data-testid="notifications-unread-badge"
                  className="absolute -top-[3px] -right-[3px] z-10 h-[9px] w-[9px] rounded-full bg-red-500 border border-red-600 ring-2 ring-background pointer-events-none"
                />
              )}
            </Button>
            {agentOffered && (
              <Button
                onClick={toggleWeldAgent}
                data-testid="weldagent-toggle"
                aria-label="WeldAgent"
                variant="outline"
                size="sm"
                className={cn(
                  "gap-1.5 shadow-none",
                  showWeldAgent && "bg-primary text-primary-foreground border-primary hover:bg-primary/90 hover:text-primary-foreground"
                )}
              >
                <img
                  src="/assets/images/weldagent/logo-light.png"
                  alt="WeldAgent"
                  width={32}
                  height={32}
                  className="h-4 w-4"
                />
                <span className="hidden md:inline">{t.platformShell.agentButton}</span>
              </Button>
            )}
            {actions}
          </div>
        </div>
      </header>
  );
}