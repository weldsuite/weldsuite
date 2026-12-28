import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { en } from '@weldsuite/i18n/locales/en';
import { GlobalNotificationsPanel } from './global-notifications-panel';

const tn = en.common.notificationsPanel;
const refresh = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));

vi.mock('@/lib/i18n/provider', async () => {
  const { en: locale } = await import('@weldsuite/i18n/locales/en');
  return {
    useI18n: () => ({
      t: locale,
      language: 'en',
      format: (text: string, values: Record<string, unknown>) =>
        text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key])),
    }),
  };
});
vi.mock('@/contexts/unified-notification-context', () => ({ useUnifiedNotifications: () => state.value }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({ useWorkspaceMembers: () => ({ data: { data: [] } }) }));
vi.mock('@/hooks/queries/use-access-requests-queries', () => ({
  useResolveAccessRequest: () => ({ mutate: vi.fn(), isPending: false, variables: undefined }),
}));
vi.mock('@/components/member-avatar', () => ({ MemberAvatar: () => null }));

function show(over: Record<string, unknown>) {
  state.value = {
    notifications: [],
    unreadCount: 0,
    isLoading: false,
    loadFailed: false,
    hasMore: false,
    refresh,
    loadMore: vi.fn(),
    markAsRead: vi.fn(),
    markAllAsRead: vi.fn(),
    deleteNotification: vi.fn(),
    ...over,
  };
  return render(<GlobalNotificationsPanel isOpen onClose={vi.fn()} />);
}

const ring = (secondsAgo: number) => ({
  id: 'ntf_1',
  category: 'message',
  notificationType: 'chat_incoming_call',
  entityId: 'call_1',
  title: 'Incoming voice call',
  body: 'Sam is calling you',
  data: { callerName: 'Sam', callType: 'voice' },
  isRead: true,
  createdAt: new Date(Date.now() - secondsAgo * 1000).toISOString(),
});

describe('GlobalNotificationsPanel', () => {
  beforeEach(() => refresh.mockClear());

  it('says so when loading failed, instead of that there is nothing', () => {
    show({ loadFailed: true });
    expect(screen.getByText(tn.loadFailed)).toBeInTheDocument();
    expect(screen.queryByText(tn.empty)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: en.common.actions.retry }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('does not say there is nothing while the first page is still to come', () => {
    show({ hasMore: true });
    expect(screen.queryByText(tn.empty)).not.toBeInTheDocument();
  });

  it('says there is nothing once that is known', () => {
    show({});
    expect(screen.getByText(tn.empty)).toBeInTheDocument();
  });

  it('shows a call that stopped ringing as a past call', () => {
    show({ notifications: [ring(7200)] });
    expect(screen.getByText('Voice call from Sam')).toBeInTheDocument();
    expect(screen.queryByText('Sam is calling you')).not.toBeInTheDocument();
  });

  it('shows a call that still rings as it is', () => {
    show({ notifications: [ring(5)] });
    expect(screen.getByText('Incoming voice call')).toBeInTheDocument();
  });
});
