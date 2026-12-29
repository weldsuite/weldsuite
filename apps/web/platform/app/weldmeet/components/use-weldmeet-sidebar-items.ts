import { useCallback } from 'react';
import { usePathname } from '@/lib/router';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { useMeeting } from '@/hooks/queries/use-weldmeet-queries';
import { isListedAsUpcoming } from './meeting-list-view';

/** The pages under /weldmeet that are not a meeting. */
const PAGES: ReadonlySet<string> = new Set(['new', 'upcoming', 'history', 'people', 'join', 'analytics']);

/** The id of the meeting that `/weldmeet/{id}` or `/weldmeet/{id}/room` shows, or null on another page. */
export function meetingIdOfPath(pathname: string): string | null {
  const segment = /^\/weldmeet\/([^/]+)/.exec(pathname)?.[1];
  return segment && !PAGES.has(segment) ? segment : null;
}

/**
 * On a meeting, marks the list it is in (Upcoming or History, like the path at
 * the top) as the open page. "New meeting" lives at `/weldmeet`, so it would
 * otherwise match every meeting.
 */
export function useWeldmeetSidebarItems(enabled: boolean) {
  const pathname = usePathname();
  const meetingId = enabled ? meetingIdOfPath(pathname) : null;
  const { data: meeting } = useMeeting(meetingId ?? '');

  const adjust = useCallback(
    (groups: MenuGroupProps[]): MenuGroupProps[] => {
      if (!meetingId) return groups;
      let list: string | null = null;
      if (meeting) list = isListedAsUpcoming(meeting) ? '/weldmeet/upcoming' : '/weldmeet/history';
      return groups.map((group) => ({
        ...group,
        items: group.items.map((item) => ({ ...item, isActive: item.href === list })),
      }));
    },
    [meetingId, meeting],
  );

  return { adjust };
}
