
import React, { useState, useEffect } from 'react';
import { BarChart3, Calendar, CalendarDays } from 'lucide-react';
import { useNavigate } from '@tanstack/react-router';
import { useAtomValue } from 'jotai';
import { useCan } from '@weldsuite/permissions/react';
import { getTranslations } from '@/lib/i18n';
import { useI18n } from '@/lib/i18n/provider';
import { usePathname } from '@/lib/router';
import { draftBookingPageTitleAtom } from '../lib/draft-booking-page';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import {
  useUserCalendars,
  useEnsureDefaultCalendar,
  useBookingPages,
} from '@/hooks/queries/use-calendar-queries';
import { useIntegrationConnections } from '@/hooks/queries/use-integration-queries';
import { isModuleOffered } from '@/lib/edition';
import { CalendarSidebarSection } from '../components/calendar-sidebar-section';
import { MiniCalendar } from '../components/calendar-sidebar-mini-calendar';
import { BookingPagesSidebarSection, type BookingPageSidebarItem } from '../components/booking-pages-sidebar-section';
import { GoogleCalendarSidebarSection } from '../components/google-calendar-sidebar-section';
import { CreateCalendarDialog } from '../components/create-calendar-dialog';

export function useCalendarSidebarItems(enabled: boolean): { menuGroups: MenuGroupProps[]; dialogs?: React.ReactNode } {
  const { t: tAll } = useI18n();
  const t = getTranslations('weldcalendar');
  const navigate = useNavigate();
  const pathname = usePathname();
  const canReadIntegrations = useCan('integrations:read');
  // Gate network calls on `enabled` — UnifiedModuleSidebar mounts this hook
  // on every page; integrations/connections requires integrations:read.
  const { data, isLoading } = useUserCalendars(enabled);
  const ensureDefault = useEnsureDefaultCalendar();
  const { data: bookingPagesData } = useBookingPages(enabled);
  // Edition flags (4.F3): integrations are WeldConnect's.
  const { data: integrationConnectionsResult } = useIntegrationConnections(
    enabled && canReadIntegrations && isModuleOffered('connect'),
  );
  const [ensured, setEnsured] = useState(false);
  const [createCalendarOpen, setCreateCalendarOpen] = useState(false);

  const isCreatingBookingPage =
    pathname === '/weldcalendar/scheduling/new' ||
    pathname === '/weldcalendar/scheduling/__draft__';
  const draftTitle = useAtomValue(draftBookingPageTitleAtom);

  const gcalConnected = React.useMemo(() => {
    const connections = integrationConnectionsResult?.data ?? [];
    return connections.some(c => c.provider === 'google_calendar' && c.status !== 'inactive');
  }, [integrationConnectionsResult]);

  // Auto-create default calendar on first load
  useEffect(() => {
    if (enabled && !isLoading && data?.data?.length === 0 && !ensured) {
      setEnsured(true);
      ensureDefault.mutate();
    }
  }, [enabled, isLoading, data, ensured, ensureDefault]);

  const calendars = data?.data || [];
  const bookingPagesRaw = bookingPagesData?.data ?? [];
  // Sort oldest → newest so newly-created pages append at the bottom of the
  // sidebar list (and the draft entry naturally sits at the end).
  const bookingPages = [...bookingPagesRaw].sort((a, b) => {
    const ta = a?.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b?.createdAt ? new Date(b.createdAt).getTime() : 0;
    return ta - tb;
  });

  const menuGroups: MenuGroupProps[] = [];

  if (enabled) {
    // Mini calendar at the top
    menuGroups.push({
      group: '',
      customContent: (
        <MiniCalendar
          onDateSelect={(date) => {
            navigate({ to: '/weldcalendar' });
            window.dispatchEvent(new CustomEvent('weldcalendar:navigate-to-date', { detail: { date: date.toISOString() } }));
          }}
        />
      ),
      items: [],
    });

    if (calendars.length > 0) {
      const ownCalendars = calendars.filter((c) => c.isOwn);
      const sharedCalendars = calendars.filter((c) => !c.isOwn);

      menuGroups.push({
        group: t.calendarSidebar.myCalendars,
        customContent: (
          <>
            <CalendarSidebarSection calendars={ownCalendars} />
            <GoogleCalendarSidebarSection isConnected={gcalConnected} />
          </>
        ),
        // `items` is unused for rendering here (customContent takes over) — it only
        // feeds cross-group active-path matching and drag-reorder bookkeeping in
        // app-sidebar-layout.tsx, both keyed by `href`. `icon` is required by
        // MenuItemProps but never read on this path.
        items: ownCalendars.map((c) => ({ title: c.name, href: `/weldcalendar?calendarId=${c.id}`, icon: Calendar })),
        onAdd: () => setCreateCalendarOpen(true),
      });

      if (sharedCalendars.length > 0) {
        menuGroups.push({
          group: t.calendarSidebar.sharedWithMe,
          customContent: <CalendarSidebarSection calendars={sharedCalendars} />,
          items: sharedCalendars.map((c) => ({ title: c.name, href: `/weldcalendar?calendarId=${c.id}`, icon: Calendar })),
        });
      }
    }

    // Booking pages section. The `+` button used to dispatch a custom event
    // that only the main calendar page listened for, so clicks from inside a
    // booking-page view (where calendar-view.tsx isn't mounted) silently
    // dropped on the floor. Navigate directly instead.
    const handleAddBookingPage = () => navigate({ to: '/weldcalendar/scheduling/new' });
    const draftBookingPage: BookingPageSidebarItem | null = isCreatingBookingPage
      ? {
          id: '__draft__',
          name: (draftTitle?.trim() || t.bookingPagesSidebar.newBookingPage),
          slug: '',
          isDraft: true,
        }
      : null;
    const realBookingPages: BookingPageSidebarItem[] = bookingPages
      .filter((bp): bp is typeof bp & { id: string } => !!bp.id)
      // `isActive` is null/undefined on rows created before the flag existed: treat as active.
      .map((bp) => ({ id: bp.id, name: bp.name, slug: bp.slug, isActive: bp.isActive !== false }));
    const sidebarBookingPages: BookingPageSidebarItem[] = draftBookingPage
      ? [...realBookingPages, draftBookingPage]
      : realBookingPages;
    menuGroups.push({
      group: t.calendarSidebar.bookingPages,
      customContent: <BookingPagesSidebarSection bookingPages={sidebarBookingPages} onAdd={handleAddBookingPage} />,
      items: sidebarBookingPages.map((bp) => ({
        title: bp.name,
        href: bp.isDraft ? '/weldcalendar/scheduling/new' : `/weldcalendar/scheduling/${bp.id}/view`,
        icon: CalendarDays,
      })),
      onAdd: handleAddBookingPage,
    });

    menuGroups.push({
      group: tAll.navigation.moduleSidebar.groups.general,
      items: [
        {
          title: tAll.navigation.moduleSidebar.weldcalendar.analytics,
          href: '/weldcalendar/analytics',
          icon: BarChart3,
          permission: 'weldcalendar:analytics:read',
        },
      ],
    });
  }

  const dialogs = (
    <CreateCalendarDialog open={createCalendarOpen} onOpenChange={setCreateCalendarOpen} />
  );

  return {
    menuGroups,
    dialogs,
  };
}
