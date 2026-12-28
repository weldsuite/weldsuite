import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Meeting } from '@/hooks/queries/use-weldmeet-queries';

interface EmptyActions {
  action: { label: string; onClick: () => void };
  secondaryAction: { label: string; onClick: () => void };
}
const navigate = vi.hoisted(() => vi.fn());
let granted: string[];
let meetings: Partial<Meeting>[];
vi.mock('@tanstack/react-router', () => ({ useRouter: () => ({}), useNavigate: () => navigate }));
vi.mock('@/hooks/queries/use-weldmeet-queries', () => ({
  useMeetings: () => ({ data: { data: meetings }, isLoading: false }),
  useCancelMeeting: () => ({ mutateAsync: vi.fn() }),
  useUpdateMeeting: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/contexts/breadcrumb-context', () => ({ useBreadcrumbs: vi.fn() }));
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
  EntityList: ({ items, renderRow, emptyState }: { items: Meeting[]; renderRow: (item: Meeting) => ReactNode; emptyState: EmptyActions }) => (
    <div>
      {items.map((item) => renderRow(item))}
      {items.length === 0 && [emptyState.action, emptyState.secondaryAction].map((action) => (
        <button type="button" key={action.label} onClick={action.onClick}>{action.label}</button>
      ))}
    </div>
  ),
}));
vi.mock('@/hooks/use-member-avatar', () => ({ useMemberAvatar: () => undefined }));

import UpcomingMeetingsPage from './page';

const meeting = (organizerId: string): Partial<Meeting> => ({
  id: 'mtg_1',
  title: 'Standup',
  organizerId,
  attendees: [],
  meetingType: 'video',
  status: 'scheduled',
  joinCode: 'wm-aaa-bbb-ccc',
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
});

describe('UpcomingMeetingsPage', () => {
  it('lets the organizer rename and cancel the meeting', () => {
    meetings = [meeting('user_me')];
    render(<UpcomingMeetingsPage />);

    const items = menuItems();
    expect(items).toContain('Rename');
    expect(items).toContain('Cancel meeting');

    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(screen.getByDisplayValue('Standup')).toBeInTheDocument();
  });

  it('offers neither to someone who was only invited', () => {
    meetings = [meeting('user_host')];
    render(<UpcomingMeetingsPage />);

    const items = menuItems();
    expect(items).toContain('Copy join code');
    expect(items).not.toContain('Rename');
    expect(items).not.toContain('Cancel meeting');
  });

  it('offers to plan or start a meeting when there is none', () => {
    meetings = [];
    render(<UpcomingMeetingsPage />);

    fireEvent.click(screen.getByRole('button', { name: 'Schedule in calendar' }));
    expect(navigate).toHaveBeenLastCalledWith({ to: '/weldmeet/new', search: { schedule: true } });
    fireEvent.click(screen.getByRole('button', { name: 'New meeting' }));
    expect(navigate).toHaveBeenLastCalledWith({ to: '/weldmeet' });
  });

  it('writes the year of a meeting in another year', () => {
    const year = new Date().getFullYear() + 2;
    meetings = [{ ...meeting('user_me'), scheduledStart: new Date(year, 2, 5, 14, 0).toISOString() }];
    render(<UpcomingMeetingsPage />);
    expect(screen.getByText(new RegExp(`Mar 5, ${year}`))).toBeInTheDocument();
  });
});
