/**
 * The inbox keeps its list as it was when a ticket opens on its own route: the
 * state, sort, filters and search are in the address, and go along.
 */

import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import type { ConversationList as ConversationListComponent } from './conversation-list';

type ListProps = Parameters<typeof ConversationListComponent>[0];

const state = vi.hoisted(() => ({
  pathname: '/welddesk/inbox',
  search: '',
  push: vi.fn<(href: string) => void>(),
  replace: vi.fn<(href: string) => void>(),
  list: undefined as unknown,
  back: undefined as (() => void) | undefined,
}));
const list = () => state.list as ListProps;

vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'u_me' } }) }));
vi.mock('@/lib/router', () => ({
  useRouter: () => ({ push: state.push, replace: state.replace }),
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('@/hooks/welddesk/use-desk-live', () => ({ useDeskInboxLive: () => undefined }));
vi.mock('@/components/welddesk/phone/desk-waiting-calls', () => ({ DeskWaitingCalls: () => null }));
vi.mock('./inbox-layout', () => ({
  InboxLayout: ({ children }: { children: ReactNode }) => children,
  DeskSplitLayout: (props: { list: ReactNode; detail: ReactNode; detailOpen: boolean }) => (
    <div data-testid="split" data-detail-open={props.detailOpen}>
      {props.list}
      {props.detail}
    </div>
  ),
}));
vi.mock('./conversation-list', () => ({
  ConversationList: (props: ListProps) => {
    state.list = props;
    return null;
  },
}));
vi.mock('./conversation-pane', () => ({
  ConversationPane: ({ onBack }: { onBack: () => void }) => {
    state.back = onBack;
    return null;
  },
}));
vi.mock('./empty-conversation-pane', () => ({ EmptyConversationPane: () => null }));

import { InboxPage } from './inbox-page';

beforeEach(() => {
  vi.useFakeTimers();
  state.pathname = '/welddesk/inbox';
  state.search = '';
  state.push.mockClear();
  state.replace.mockClear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('InboxPage', () => {
  it('writes a filter to the address, and leaves out the standard ones', () => {
    render(<InboxPage />);
    act(() => list().onStateChange('closed'));
    expect(state.replace).toHaveBeenLastCalledWith('/welddesk/inbox?state=closed');
    state.search = 'state=closed&assignee=mine';
    cleanup();
    render(<InboxPage />);
    act(() => list().onStateChange('open'));
    expect(state.replace).toHaveBeenLastCalledWith('/welddesk/inbox?assignee=mine');
  });

  it('opens a ticket and goes back with the same list', () => {
    state.search = 'state=closed&sort=sla_due&priority=high&q=toast';
    render(<InboxPage channel="email" />);
    act(() => list().onSelect('dconv_1'));
    const opened = state.push.mock.lastCall![0];
    expect(opened).toBe('/welddesk/inbox/email/dconv_1?state=closed&sort=sla_due&priority=high&q=toast');

    // The ticket's route draws the page anew.
    cleanup();
    state.pathname = '/welddesk/inbox/email/dconv_1';
    render(<InboxPage channel="email" conversationId="dconv_1" />);
    expect(list()).toMatchObject({ state: 'closed', sort: 'sla_due', search: 'toast', ticketFilters: { priority: 'high' } });
    expect(list().filters).toEqual({ channel: 'email', q: 'toast' });

    act(() => state.back?.());
    expect(state.push).toHaveBeenLastCalledWith('/welddesk/inbox/email?state=closed&sort=sla_due&priority=high&q=toast');
  });

  it('searches once typing pauses, and takes a search along that is still being typed', () => {
    render(<InboxPage />);
    act(() => list().onSearchChange('toa'));
    act(() => list().onSearchChange('toast'));
    expect(list().search).toBe('toast');
    expect(state.replace).not.toHaveBeenCalled();
    expect(list().hrefOf('dconv_1')).toBe('/welddesk/inbox/dconv_1?q=toast');
    act(() => vi.advanceTimersByTime(300));
    expect(state.replace).toHaveBeenCalledExactlyOnceWith('/welddesk/inbox?q=toast');
  });

  it('empties the search box when the address is opened without one', () => {
    state.search = 'q=toast';
    const view = render(<InboxPage />);
    expect(list().search).toBe('toast');
    state.search = 'assignee=mine';
    view.rerender(<InboxPage />);
    expect(list().search).toBe('');
  });

  it('shows the list, not an empty ticket, on a phone in a channel inbox', () => {
    state.pathname = '/welddesk/inbox/email';
    const view = render(<InboxPage channel="email" />);
    expect(view.getByTestId('split').dataset.detailOpen).toBe('false');
  });
});
