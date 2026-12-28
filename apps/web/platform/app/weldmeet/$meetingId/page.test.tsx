import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import type { MeetingIntelligenceProps } from '@/components/weldcrm/calls/meeting-intelligence/types';

const updateMeeting = vi.fn();
const deleteMeeting = vi.fn();
let granted: string[];
let organizerId: string;
let planned: { scheduledStart?: string; scheduledEnd?: string };
let shown: MeetingIntelligenceProps;
vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ meetingId: 'mtg_1' }),
  useNavigate: () => vi.fn(),
}));
vi.mock('@/hooks/queries/use-weldmeet-queries', () => ({
  useMeeting: () => ({
    data: { id: 'mtg_1', title: 'Standup', organizerId, attendees: [], meetingType: 'video', status: 'scheduled', ...planned },
    isLoading: false,
  }),
  useLatestSession: () => ({ data: null }),
  useUpdateMeeting: () => ({ mutate: updateMeeting }),
  useDeleteMeeting: () => ({ mutateAsync: deleteMeeting }),
  useUpdateMeetingPolicy: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/queries/use-weldmeet-recording-queries', () => ({
  useMeetingRecording: () => ({ data: null, isError: false, isFetching: false, refetch: vi.fn() }),
  useSessionRecording: () => ({ data: undefined }),
  useRecordingAccess: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/components/weldcrm/calls/meeting-intelligence', () => ({
  MeetingIntelligence: (props: MeetingIntelligenceProps) => {
    shown = props;
    return null;
  },
}));
vi.mock('@weldsuite/weldmeet-ui', () => ({ HostControlsPanel: () => null }));
vi.mock('../components/meeting-chat-history', () => ({ MeetingChatHistory: () => null }));
vi.mock('../components/meeting-invite-picker', () => ({ MeetingInvitePicker: () => null }));
vi.mock('../components/recording-dialogs', () => ({
  DeleteRecordingDialog: () => null,
  RecordingAiEstimateDialog: () => null,
}));
vi.mock('../components/use-recording-download', () => ({ useDownloadRecording: () => ({ download: vi.fn() }) }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissions: () => ({ can: (key: string) => granted.includes(key) }) }));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  useAuth: () => ({ userId: 'user_me', orgId: 'org_1' }),
}));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));

import MeetingDetailPage from './page';

beforeEach(() => {
  granted = [];
  planned = {};
  updateMeeting.mockReset();
  deleteMeeting.mockReset();
});

describe('MeetingDetailPage', () => {
  it('lets the organizer rename and delete the meeting', async () => {
    organizerId = 'user_me';
    render(<MeetingDetailPage />);

    shown.onTitleChange?.('Daily');
    expect(updateMeeting).toHaveBeenCalledWith({ id: 'mtg_1', data: { title: 'Daily' } });

    deleteMeeting.mockResolvedValueOnce(undefined);
    expect(await shown.onDelete?.('mtg_1')).toEqual({ success: true });
    deleteMeeting.mockRejectedValueOnce(new Error('No'));
    expect(await shown.onDelete?.('mtg_1')).toEqual({ success: false, error: 'No' });

    act(() => shown.headerMenuActions?.onRename?.());
    expect(screen.getByDisplayValue('Standup')).toBeInTheDocument();
  });

  it('offers neither to someone who was only invited', () => {
    organizerId = 'user_host';
    render(<MeetingDetailPage />);

    expect(shown.onDelete).toBeUndefined();
    expect(shown.onTitleChange).toBeUndefined();
    expect(shown.headerMenuActions?.onRename).toBeUndefined();
    expect(shown.headerMenuActions?.onScheduleAgain).toBeDefined();
  });

  it('passes the planned end on only when the meeting has a planned start', () => {
    organizerId = 'user_host';
    const { unmount } = render(<MeetingDetailPage />);
    expect(shown.call.endDate).toBeUndefined();
    unmount();

    planned = { scheduledStart: '2999-01-01T09:00:00Z', scheduledEnd: '2999-01-01T09:30:00Z' };
    render(<MeetingDetailPage />);
    expect(shown.call.endDate).toBe('2999-01-01T09:30:00Z');
    expect(shown.breadcrumbs?.[0]).toEqual({ label: 'WeldMeet', href: '/weldmeet' });
  });
});
