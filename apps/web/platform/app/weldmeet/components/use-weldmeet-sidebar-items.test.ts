import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const state = vi.hoisted(() => ({ pathname: '/weldmeet', meeting: undefined as Record<string, unknown> | undefined }));
const useMeeting = vi.hoisted(() => vi.fn());
vi.mock('@/lib/router', () => ({ usePathname: () => state.pathname }));
vi.mock('@/hooks/queries/use-weldmeet-queries', () => ({ useMeeting }));

import { meetingIdOfPath, useWeldmeetSidebarItems } from './use-weldmeet-sidebar-items';

describe('meetingIdOfPath', () => {
  it('reads the meeting of its own pages', () => {
    expect(meetingIdOfPath('/weldmeet/mtg_1')).toBe('mtg_1');
    expect(meetingIdOfPath('/weldmeet/mtg_1/room')).toBe('mtg_1');
  });

  it.each(['/weldmeet', '/weldmeet/new', '/weldmeet/upcoming', '/weldmeet/history', '/weldmeet/people', '/weldmeet/analytics', '/weldcall/x'])(
    'has none on %s',
    (path) => {
      expect(meetingIdOfPath(path)).toBeNull();
    },
  );
});

describe('useWeldmeetSidebarItems', () => {
  const groups = [
    {
      group: '',
      items: [
        { title: 'New meeting', href: '/weldmeet' },
        { title: 'Upcoming', href: '/weldmeet/upcoming' },
        { title: 'History', href: '/weldmeet/history' },
      ],
    },
  ] as never;

  const open = (enabled = true) => {
    const { result } = renderHook(() => useWeldmeetSidebarItems(enabled));
    return result.current.adjust(groups).flatMap((group) => group.items.filter((item) => item.isActive).map((item) => item.href));
  };

  beforeEach(() => {
    state.pathname = '/weldmeet/mtg_1';
    state.meeting = undefined;
    useMeeting.mockReset().mockImplementation(() => ({ data: state.meeting }));
  });

  it('marks Upcoming for a planned meeting and History for one that ran', () => {
    state.meeting = { id: 'mtg_1', status: 'scheduled', scheduledStart: '2999-01-01T09:00:00Z' };
    expect(open()).toEqual(['/weldmeet/upcoming']);
    state.meeting = { id: 'mtg_1', status: 'completed', scheduledStart: '2020-01-01T09:00:00Z' };
    expect(open()).toEqual(['/weldmeet/history']);
  });

  it('marks nothing while the meeting loads', () => {
    expect(open()).toEqual([]);
  });

  it('leaves the menu alone on another page and in another app', () => {
    state.pathname = '/weldmeet/upcoming';
    const { result } = renderHook(() => useWeldmeetSidebarItems(true));
    expect(result.current.adjust(groups)).toBe(groups);
    state.pathname = '/weldmeet/mtg_1';
    open(false);
    expect(useMeeting).toHaveBeenLastCalledWith('');
  });
});
