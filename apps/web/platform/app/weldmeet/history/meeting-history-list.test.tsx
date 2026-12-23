import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Meeting } from '@/hooks/queries/use-weldmeet-queries';

const deleteMeeting = vi.fn();
let granted: string[];
let meetings: Partial<Meeting>[];
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn() }));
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
  EntityList: ({ items, renderRow }: { items: Meeting[]; renderRow: (item: Meeting) => ReactNode }) => (
    <div>{items.map((item) => renderRow(item))}</div>
  ),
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
