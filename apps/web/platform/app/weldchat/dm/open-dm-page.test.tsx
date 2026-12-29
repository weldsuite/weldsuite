import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError } from '@weldsuite/api-client';

const state = vi.hoisted(() => ({
  navigate: vi.fn(),
  dm: { data: undefined, error: null } as { data: unknown; error: unknown },
}));

vi.mock('@tanstack/react-router', () => ({
  useParams: () => ({ userId: 'user_ann' }),
  useNavigate: () => state.navigate,
}));
vi.mock('@/lib/i18n/provider', () => ({
  useI18n: () => ({
    t: { weldchat: { dm: { conversationNotFound: 'Conversation not found', invitationPending: 'Not accepted yet' } } },
  }),
}));
vi.mock('../lib/message-search', () => ({ useMessageDeepLink: () => ({ targetMessageId: 'msg_1', clearTarget: vi.fn() }) }));
vi.mock('@/hooks/queries/use-weldchat-queries', () => ({
  useDmByUser: () => ({ ...state.dm, refetch: vi.fn() }),
  weldchatKeys: { channelDetail: (id: string) => ['channels', id] },
}));
vi.mock('../components/chat-page-skeleton', () => ({ ChatPageSkeleton: () => <div data-testid="skeleton" /> }));
vi.mock('@weldsuite/ui/components/error-banner', () => ({ ErrorState: () => <div data-testid="error" /> }));

import OpenDmPage from './open-dm-page';

function renderPage(queryClient = new QueryClient()) {
  render(
    <QueryClientProvider client={queryClient}>
      <OpenDmPage />
    </QueryClientProvider>,
  );
  return queryClient;
}

const dm = { data: { id: 'ch_dm', type: 'dm', otherMembers: [] } };

beforeEach(() => {
  state.navigate.mockReset();
  state.dm = { data: undefined, error: null };
});

describe('OpenDmPage', () => {
  it("moves on to the conversation's own address, keeping the message link, with what it found", () => {
    state.dm = { data: dm, error: null };
    const queryClient = renderPage();
    expect(state.navigate).toHaveBeenCalledWith({
      to: '/weldchat/$channelId',
      params: { channelId: 'ch_dm' },
      search: { msg: 'msg_1' },
      replace: true,
    });
    expect(queryClient.getQueryData(['channels', 'ch_dm'])).toEqual(dm);
  });

  it('waits while the DM is looked up', () => {
    renderPage();
    expect(screen.getByTestId('skeleton')).toBeTruthy();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it("says an invitee can't be messaged yet, also over a DM cached from before", () => {
    const error = new ApiError('conflict', 409, {
      error: { code: 'CONFLICT', message: 'x', details: { reason: 'invitation_pending', userIds: ['user_ann'] } },
    });
    state.dm = { data: dm, error };
    renderPage();
    expect(screen.getByText('Not accepted yet')).toBeTruthy();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it('says when there is no such person, and offers a retry when the server is away', () => {
    state.dm = { data: undefined, error: new ApiError('not found', 404, {}) };
    renderPage();
    expect(screen.getByText('Conversation not found')).toBeTruthy();
    state.dm = { data: undefined, error: new ApiError('unavailable', 503, {}) };
    renderPage();
    expect(screen.getByTestId('error')).toBeTruthy();
  });
});
