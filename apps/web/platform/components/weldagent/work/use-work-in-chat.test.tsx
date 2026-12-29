import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { encodeVisualMarker, type WorkVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';

type Listener = (event: { event: string; data: unknown }) => void;
const mocks = vi.hoisted(() => ({ mobile: false, listener: null as unknown }));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => mocks.mobile }));
vi.mock('@/lib/auth', () => ({ useUser: () => ({ user: { id: 'usr_1' } }) }));
vi.mock('@weldsuite/realtime/react', () => ({
  useTopic: (_topic: string, listener: unknown) => {
    mocks.listener = listener;
  },
}));

import { useLiveWork, useWorkInChat, workInReplies, type Reply } from './use-work-in-chat';
import { useWork, WorkProvider } from './work-context';

const work = (id: string, finding?: string): WorkVisual => ({ type: 'work', kind: 'sheet', id, title: id, finding });
const reply = (id: string, ...shown: WorkVisual[]): Reply => ({
  id,
  content: `${shown.map((one) => encodeVisualMarker(one)).join('')}Here it is.`,
});
const wrapper = ({ children }: { children: ReactNode }) => <WorkProvider agentName="Triage">{children}</WorkProvider>;

beforeEach(() => {
  mocks.mobile = false;
});

describe('workInReplies', () => {
  it('lists newest first, each item once with its latest finding', () => {
    const found = workInReplies([reply('m1', work('a', 'old'), work('b')), { id: 'm2', content: 'Hi' }, reply('m3', work('a', 'new'))]);
    expect(found.map((one) => [one.replyId, one.work.id, one.work.finding])).toEqual([
      ['m3', 'a', 'new'],
      ['m1', 'b', undefined],
    ]);
  });
});

describe('useWorkInChat', () => {
  const chat = (replies: Reply[], ready: boolean) =>
    renderHook(
      (props: { replies: Reply[]; ready: boolean }) => {
        useWorkInChat(props.replies, props.ready);
        return useWork();
      },
      { wrapper, initialProps: { replies, ready } },
    );

  it('opens what a new reply shows, and leaves what was there closed', () => {
    const { result, rerender } = chat([], false);
    const old = reply('m1', work('a'));
    rerender({ replies: [old], ready: true });
    expect(result.current?.items).toHaveLength(1);
    expect(result.current?.open).toBeNull();
    rerender({ replies: [old, reply('m2', work('b'))], ready: true });
    expect(result.current?.open?.id).toBe('b');
  });

  it('opens nothing by itself on a phone', () => {
    mocks.mobile = true;
    const { result, rerender } = chat([], true);
    rerender({ replies: [reply('m1', work('a'))], ready: true });
    expect(result.current?.open).toBeNull();
    expect(result.current?.items).toHaveLength(1);
  });
});

describe('useLiveWork', () => {
  const live = (active: boolean) =>
    renderHook(
      () => {
        useLiveWork({ active, conversationId: 'conv_1' });
        return useWork();
      },
      { wrapper },
    );
  const announce = (conversationId: string) =>
    act(() => (mocks.listener as Listener)({ event: 'weldagent.work', data: { conversationId, work: work('a'), at: { range: 'A1' } } }));

  it('opens what the agent is making in this chat only', () => {
    const { result } = live(true);
    announce('conv_2');
    expect(result.current?.open).toBeNull();
    announce('conv_1');
    expect(result.current?.open?.id).toBe('a');
  });

  it('stays quiet when this chat is not waiting for an answer', () => {
    const { result } = live(false);
    announce('conv_1');
    expect(result.current?.open).toBeNull();
  });
});
