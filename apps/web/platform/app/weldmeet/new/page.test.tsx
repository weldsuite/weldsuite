import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@weldsuite/i18n/provider';

const navigate = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({ search: {} as Record<string, unknown> }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => navigate, useSearch: () => state.search }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ orgId: 'org_1', userId: 'user_me' }) }));
vi.mock('@/hooks/queries/use-weldmeet-queries', () => ({
  useCreateMeeting: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useJoinByCode: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMeeting: () => ({ data: undefined }),
  useUpcomingMeetings: () => ({ data: [] }),
}));
vi.mock('@/hooks/queries/use-calendar-queries', () => ({ useUserCalendars: () => ({ data: { data: [] } }) }));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
vi.mock('@/contexts/workspace-context', () => ({ useWorkspaceId: () => 'ws_1' }));
vi.mock('@/lib/api/use-app-api', () => ({ useAppApiClient: () => ({ getClient: vi.fn() }) }));
vi.mock('@/contexts/weldmeet-call-context', () => ({ useWeldMeetCallOptional: () => null }));
vi.mock('@/contexts/active-call-context', () => ({ useCallSwitchOptional: () => ({ runWithSwitch: vi.fn() }) }));
vi.mock('../components/meeting-invite-picker', () => ({ MeetingInvitePicker: () => null }));
vi.mock('@/app/weldcalendar/components/calendar-view', () => ({ QuickCreateCard: () => <div>Schedule card</div> }));

import NewMeetingPage from './page';

beforeEach(() => {
  navigate.mockReset();
  state.search = {};
});

describe('NewMeetingPage, planning a meeting', () => {
  it('stays closed until it is asked for', () => {
    render(<I18nProvider initialLanguage="en"><NewMeetingPage /></I18nProvider>);
    expect(screen.queryByText('Schedule card')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('opens the card from the link of the empty Upcoming list, once', () => {
    state.search = { schedule: true };
    render(<I18nProvider initialLanguage="en"><NewMeetingPage /></I18nProvider>);
    expect(screen.getByText('Schedule card')).toBeInTheDocument();
    // A reload starts clean.
    expect(navigate).toHaveBeenCalledWith({ to: '.', search: {}, replace: true });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByText('Schedule card')).toBeNull();
  });
});
