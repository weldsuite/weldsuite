import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { GroupConfig } from '@/components/entity-list';
import type { Meeting } from '@/hooks/queries/use-weldmeet-queries';

const deleteMeeting = vi.fn();
let granted: string[];
let meetings: Partial<Meeting>[];
/** The meetings under each group heading. */
let grouped: Record<string, string[]>;
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({}), useNavigate: () => vi.fn() }));
vi.mock('@/hooks/queries/use-weldmeet-queries', () => ({
  useMeetings: () => ({ data: { data: meetings }, isLoading: false }),
  useRecordingsList: () => ({ data: [] }),
  useDeleteMeeting: () => ({ mutateAsync: deleteMeeting }),
  useUpdateMeeting: () => ({ mutate: vi.fn() }),
}));
vi.mock('../components/use-recording-download', () => ({ useDownloadRecording: () => ({ download: vi.fn() }) }));
vi.mock('../components/recording-dialogs', () => ({
  DeleteRecordingDialog: () => null,
  RecordingAiEstimateDialog: () => null,
}));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: (key: string) => granted.includes(key) }) }));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ userId: 'user_me', orgId: 'org_1' }),
}));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));
vi.mock('@/lib/i18n/date-locale', () => ({ useDateLocale: () => ({ intlLocale: 'en-US' }) }));
// Only the rows matter here, not the list's filters and virtual scrolling.
vi.mock('@/components/entity-list', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/entity-list')>()),
  EntityList: ({ items, renderRow, groups }: {
    items: Meeting[];
    renderRow: (item: Meeting) => ReactNode;
    groups: GroupConfig<Meeting>[];
  }) => {
    grouped = Object.fromEntries(
      groups.map((group) => [group.id, items.filter(group.filter).map((item) => item.id)]).filter(([, ids]) => ids?.length),
    );
    return <div>{items.map((item) => renderRow(item))}</div>;
  },
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));

import { MeetingHistoryList } from './meeting-history-list';

const meeting = (organizerId: string): Partial<Meeting> => ({
  id: 'mtg_1',
  title: 'Standup',
  organizerId,
  attendees: [],
  meetingType: 'video',
  status: 'completed',
  joinCode: 'wm-aaa-bbb-ccc',
  createdAt: '2026-12-01T10:00:00.000Z',
});

/** Opens the only row's menu and returns its item names. */
function menuItems() {
  // The row itself is a labelled button; the menu trigger is the one with a popup.
  const trigger = screen.getAllByRole('button').find((button) => button.getAttribute('aria-haspopup') === 'menu');
  fireEvent.keyDown(trigger!, { key: 'Enter' });
  return screen.getAllByRole('menuitem').map((item) => item.textContent);
}

beforeEach(() => {
  granted = [];
  deleteMeeting.mockReset().mockResolvedValue(undefined);
});

describe('MeetingHistoryList', () => {
  it('lets the organizer rename and delete the meeting', () => {
    meetings = [meeting('user_me')];
    render(<MeetingHistoryList filter={{ view: 'history' }} />);

    expect(menuItems()).toContain('Rename');
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete meeting' }));
    expect(deleteMeeting).toHaveBeenCalledWith('mtg_1');
  });

  it('offers neither to someone who was only invited', () => {
    meetings = [meeting('user_host')];
    render(<MeetingHistoryList filter={{ view: 'history' }} />);

    const items = menuItems();
    expect(items).toContain('Copy join code');
    expect(items).not.toContain('Rename');
    expect(items).not.toContain('Delete meeting');
  });
});

describe('MeetingHistoryList groups', () => {
  afterEach(() => vi.useRealTimers());

  /** One meeting on each day (local time) and the group it is listed under on `today`. */
  function groupsOn(today: Date, days: Record<string, Date>) {
    vi.useFakeTimers({ now: today, toFake: ['Date'] });
    meetings = Object.entries(days).map(([id, day]) => ({ ...meeting('user_me'), id, createdAt: day.toISOString() }));
    render(<MeetingHistoryList filter={{ view: 'history' }} />);
    return grouped;
  }

  it('lists yesterday once on a Sunday, in a week that starts on Monday', () => {
    // Sunday 27 December 2026.
    expect(groupsOn(new Date(2026, 11, 27, 14), {
      saturday: new Date(2026, 11, 26, 10),
      monday: new Date(2026, 11, 21, 10),
      lastSunday: new Date(2026, 11, 20, 10),
      start: new Date(2026, 11, 2, 10),
    })).toEqual({ yesterday: ['saturday'], 'this-week': ['monday'], 'last-week': ['lastSunday'], 'this-month': ['start'] });
  });

  it('lists yesterday once on a Monday, when it was last week', () => {
    expect(groupsOn(new Date(2026, 11, 28, 14), {
      sunday: new Date(2026, 11, 27, 10),
      saturday: new Date(2026, 11, 26, 10),
    })).toEqual({ yesterday: ['sunday'], 'last-week': ['saturday'] });
  });

  it('lists last week once when it was in another month', () => {
    // Friday 1 January 2027.
    expect(groupsOn(new Date(2027, 0, 1, 14), {
      yesterday: new Date(2026, 11, 31, 10),
      monday: new Date(2026, 11, 28, 10),
      lastWeek: new Date(2026, 11, 22, 10),
      before: new Date(2026, 11, 2, 10),
    })).toEqual({ yesterday: ['yesterday'], 'this-week': ['monday'], 'last-week': ['lastWeek'], older: ['before'] });
  });
});
