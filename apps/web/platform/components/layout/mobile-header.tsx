
import * as React from 'react';
import { Bell, Menu, Home, Search } from 'lucide-react';
import { useTranslations } from '@weldsuite/i18n/client';
import { Button } from '@weldsuite/ui/components/button';
import { useMobileNav } from '@/contexts/mobile-nav-context';
import { useWeldMeetCallOptional } from '@/contexts/weldmeet-call-context';
import { useWeldChatCallOptional } from '@/contexts/weldchat-call-context';
import { openCommandPalette } from '@/components/layout/command-palette';
import { useUnifiedNotifications } from '@/contexts/unified-notification-context';
import { useCalendarDrawerOpen } from '@/hooks/use-calendar-drawer-open';
import { useNotificationsPanelOpen } from '@/hooks/use-notifications-panel-open';
import { cn } from '@/lib/utils';
import { isModuleOffered } from '@/lib/edition';
import { useTheme } from '@/hooks/use-theme';

interface MobileHeaderProps {
  className?: string;
}

/** A live (not idle / ended) call that is shown fullscreen. */
function isFullscreenCall(call: { isFullscreen: boolean; status: string } | null | undefined) {
  return !!call?.isFullscreen && call.status !== 'idle' && call.status !== 'ended';
}

type ModuleInfo = ReturnType<typeof useMobileNav>['moduleInfo'];

/** The open app's wordmark, or its icon and name when it has none. */
function ModuleBrand({ moduleInfo, darkLogo }: Readonly<{ moduleInfo: ModuleInfo; darkLogo: boolean }>) {
  const Icon = moduleInfo?.icon || Home;
  const name = moduleInfo?.name || 'WeldSuite';
  const logo = moduleInfo?.logo;
  // Not every module has a wordmark (see the icon-only logos in app-registry).
  const wordmark = darkLogo ? logo?.textDark : logo?.textLight;
  const logoIcon = darkLogo ? logo?.iconDark : logo?.iconLight;

  if (wordmark) return <img src={wordmark} alt={name} width={80} height={20} className="h-5 w-auto" />;
  return (
    <>
      {!moduleInfo?.hideIconOnMobile &&
        (logoIcon ? (
          <img src={logoIcon} alt="" width={20} height={20} className="h-5 w-5 shrink-0 object-contain" />
        ) : (
          <Icon className="h-5 w-5" />
        ))}
      <span className="truncate font-semibold">{name}</span>
    </>
  );
}

export function MobileHeader({ className }: Readonly<MobileHeaderProps>) {
  const t = useTranslations();
  const { isOpen, toggleOpen, moduleInfo, showWeldAgent, setShowWeldAgent, toggleWeldAgent, headerVariant } = useMobileNav();
  const [showNotifications, setShowNotifications] = useNotificationsPanelOpen();
  const [showCalendar, setShowCalendar] = useCalendarDrawerOpen();
  const { unreadCount } = useUnifiedNotifications();
  const { resolvedTheme } = useTheme();
  const meetCall = useWeldMeetCallOptional();
  const chatCall = useWeldChatCallOptional();
  const meetingFullscreen = isFullscreenCall(meetCall) || isFullscreenCall(chatCall);
  const isDark = resolvedTheme === 'dark';

  const isGlass = headerVariant === 'glass';

  // One drawer at a time, like the desktop header: each covers the page here.
  const handleNotifications = () => {
    const next = !showNotifications;
    if (next) {
      if (showWeldAgent) setShowWeldAgent(false);
      if (showCalendar) setShowCalendar(false);
      window.dispatchEvent(new CustomEvent('close-detail-panels'));
    }
    setShowNotifications(next);
  };
  const handleWeldAgent = () => {
    if (showNotifications) setShowNotifications(false);
    toggleWeldAgent();
  };
  const buttonClassName = cn(
    'h-8 w-8 shrink-0 shadow-none',
    isGlass && 'bg-white/15 hover:bg-white/25 backdrop-blur-md border-white/20 text-white',
  );

  // A fullscreen meeting or chat call brings its own header and sits at z-50,
  // below this one: step aside instead of covering its title and buttons.
  if (meetingFullscreen) return null;

  return (
    <header
      data-slot="mobile-header"
      className={cn(
        // Drop below the sheet overlay (z-50) when the mobile menu is open so the
        // overlay's bg-black/50 dims the header the same as the rest of the page.
        'md:hidden fixed top-0 left-0 right-0 flex h-14 items-center gap-3 px-4',
        isOpen ? 'z-40' : 'z-[60]',
        // A dialog over the whole screen (WeldPhotos' viewer) has a bar of its own there.
        '[body:has([data-fullscreen-dialog])_&]:hidden',
        // An open record covers a phone's screen, with its name and buttons at the top.
        '[body:has([data-mobile-fullscreen-panel])_&]:hidden',
        isGlass
          ? 'bg-white/10 backdrop-blur-xl border-b border-white/10'
          : 'border-b bg-background',
        className
      )}
    >
      <Button
        variant="outline"
        size="icon"
        className={cn(
          "h-8 w-8",
          isGlass
            ? "bg-white/15 hover:bg-white/25 backdrop-blur-md border-white/20 text-white"
            : "border-gray-200 dark:border-border"
        )}
        onClick={toggleOpen}
        aria-label={t('sweep.shared.toggleNavigationMenu')}
      >
        <Menu className="h-4 w-4" />
      </Button>
      <div className={cn("flex min-w-0 items-center gap-2 flex-1", isGlass && "text-white")}>
        <ModuleBrand moduleInfo={moduleInfo} darkLogo={isDark || isGlass} />
      </div>
      <Button
        variant="outline"
        size="icon"
        className={buttonClassName}
        onClick={() => openCommandPalette()}
        aria-label={t('common.actions.search')}
        aria-haspopup="dialog"
      >
        <Search className="h-4 w-4" />
      </Button>
      <Button
        variant={showNotifications ? 'default' : 'outline'}
        size="icon"
        className={cn('relative', showNotifications ? 'h-8 w-8 shrink-0 shadow-none' : buttonClassName)}
        onClick={handleNotifications}
        aria-label={t('sweep.shared.notifications')}
        aria-pressed={showNotifications}
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-[3px] -right-[3px] h-[9px] w-[9px] rounded-full bg-red-500 border border-red-600 ring-2 ring-background pointer-events-none" />
        )}
      </Button>
      {/* Edition flags (4.F3): WeldAgent needs the agent module. */}
      {isModuleOffered('agent') && (
        <Button
          onClick={handleWeldAgent}
          variant={showWeldAgent ? "default" : "outline"}
          size="sm"
          className={cn(
            "gap-2 shadow-none",
            isGlass && !showWeldAgent && "bg-white/15 hover:bg-white/25 backdrop-blur-md border-white/20 text-white",
            showWeldAgent && "bg-primary text-primary-foreground hover:bg-primary/90"
          )}
        >
          <img
            src="/assets/images/weldagent/icon.svg"
            alt="WeldAgent"
            width={16}
            height={16}
            className="h-4 w-4"
          />
        </Button>
      )}
    </header>
  );
}
