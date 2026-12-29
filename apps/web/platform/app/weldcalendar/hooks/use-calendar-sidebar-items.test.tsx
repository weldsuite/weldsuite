import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('@/lib/i18n/provider', async () => {
  const { en } = await import('@weldsuite/i18n/locales/en');
  return { useI18n: () => ({ t: en, language: 'en' }) };
});
vi.mock('@/lib/router', () => ({ usePathname: () => '/weldcalendar' }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@weldsuite/permissions/react', () => ({ useCan: () => false }));
vi.mock('@/hooks/queries/use-integration-queries', () => ({ useIntegrationConnections: () => ({ data: undefined }) }));
vi.mock('@/hooks/queries/use-calendar-queries', () => ({
  useUserCalendars: () => ({ data: undefined, isLoading: true }),
  useEnsureDefaultCalendar: () => ({ mutate: vi.fn() }),
  useBookingPages: () => ({ data: { data: [] } }),
}));
vi.mock('../components/calendar-sidebar-section', () => ({ CalendarSidebarSection: () => null }));
vi.mock('../components/calendar-sidebar-mini-calendar', () => ({ MiniCalendar: () => null }));
vi.mock('../components/booking-pages-sidebar-section', () => ({ BookingPagesSidebarSection: () => null }));
vi.mock('../components/google-calendar-sidebar-section', () => ({ GoogleCalendarSidebarSection: () => null }));
vi.mock('../components/create-calendar-dialog', () => ({ CreateCalendarDialog: () => null }));

import { useCalendarSidebarItems } from './use-calendar-sidebar-items';

const groups = (enabled: boolean) => renderHook(() => useCalendarSidebarItems(enabled)).result.current.menuGroups;

describe('WeldCalendar sidebar: Analytics', () => {
  it('asks for the permission to read the numbers', () => {
    expect(groups(true).at(-1)?.items).toEqual([
      expect.objectContaining({
        title: 'Analytics',
        href: '/weldcalendar/analytics',
        permission: 'weldcalendar:analytics:read',
      }),
    ]);
  });

  it('adds nothing in another app', () => {
    expect(groups(false)).toEqual([]);
  });
});
