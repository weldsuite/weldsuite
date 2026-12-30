import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { I18nProvider } from '@weldsuite/i18n/provider';
import { en } from '@weldsuite/i18n/locales/en';
import type { AgentReady, ReadyWork } from '@weldsuite/app-api-client/schemas/weldagent';

const mocks = vi.hoisted(() => ({ ready: vi.fn(), markSeen: vi.fn(), drafts: vi.fn(), can: vi.fn() }));
vi.mock('@/hooks/queries/use-draft-answer-queries', () => ({ useWaitingDraftAnswers: mocks.drafts }));
vi.mock('@weldsuite/permissions/react', () => ({ usePermissionsMaybe: () => ({ can: mocks.can }) }));
vi.mock('@/hooks/queries/use-weldagent-queries', () => ({
  useAgentReady: mocks.ready,
  useMarkWorkSeen: () => ({ mutate: mocks.markSeen }),
}));
vi.mock('@/lib/router', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

import { ReadyList } from './ready-list';
import { readyWorkPath, useReadyItems } from './use-ready-items';
import { barsOf } from './work-bars';

const tr = en.weldsuiteHome.ready;
const wrapper = ({ children }: { children: ReactNode }) => <I18nProvider initialLanguage="en">{children}</I18nProvider>;

const work = (n: number, agentId: string | null = 'agt_1'): ReadyWork => ({
  messageId: `msg_${n}`,
  conversationId: `cnv_${n}`,
  agentId,
  agentName: agentId && 'Support analyst',
  createdAt: '2026-12-29T10:00:00Z',
  work: {
    type: 'work',
    kind: 'sheet',
    id: `sht_${n}`,
    title: `Tickets ${n}`,
    finding: `Finding ${n}`,
    preview: [
      ['Customer', 'Open', 'Hours'],
      ['A', 3, 2.1],
      ['B', 9, 6.4],
    ],
    points: [{ label: 'B waits long', range: 'C3' }],
  },
});

const show = (data: Partial<AgentReady>) => mocks.ready.mockReturnValue({ data: { work: [], approvals: [], ...data } });
const items = () => renderHook(() => useReadyItems(true), { wrapper }).result.current.items;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.drafts.mockReturnValue({ data: undefined });
  mocks.can.mockReturnValue(true);
});

describe('Ready for you', () => {
  it('shows nothing while nothing is ready', () => {
    show({});
    const { container } = render(<ReadyList items={items()} />, { wrapper });
    expect(container).toBeEmptyDOMElement();
  });

  it('leads with the finding and opens the work in its chat', async () => {
    show({ work: [work(1), work(2, null)] });
    render(<ReadyList items={items()} />, { wrapper });
    const [first, second] = screen.getAllByRole('listitem');
    expect(within(first!).getByRole('heading', { name: 'Finding 1' })).toBeInTheDocument();
    expect(within(first!).getByText('Tickets 1, from Support analyst')).toBeInTheDocument();
    expect(within(first!).getByRole('link', { name: tr.takeMeThrough })).toHaveAttribute('href', '/agents/agt_1?show=sht_1');
    expect(within(second!).getByRole('link', { name: tr.showMe })).toHaveAttribute(
      'href',
      '/new-chat?conversation=cnv_2&show=sht_2',
    );
    await userEvent.click(within(first!).getByRole('button', { name: `Take off the list: Finding 1` }));
    expect(mocks.markSeen).toHaveBeenCalledWith('cnv_1');
  });

  it('keeps room for what waits for a yes, and stays short', () => {
    show({
      work: [1, 2, 3, 4, 5].map((n) => work(n)),
      approvals: [{ agentId: 'agt_9', agentName: 'Invoice chaser', count: 1 }],
    });
    const list = items();
    expect(list.map((item) => item.key)).toEqual(['agent:msg_1', 'agent:msg_2', 'agent:msg_3', 'approval:agt_9']);
    expect(list[3]).toMatchObject({ title: '1 action waits for your yes', href: '/agents/agt_9' });
  });

  it('lists mail with a draft answer, two at most, between the work and what waits for a yes', () => {
    show({ work: [1, 2, 3].map((n) => work(n)), approvals: [{ agentId: 'agt_9', agentName: 'Invoice chaser', count: 1 }] });
    mocks.drafts.mockReturnValue({
      data: [
        { messageId: 'mm_1', accountId: 'acc_1', from: { name: 'Mirjam Bakker', email: 'm@b.test' }, subject: 'Kitchen?' },
        { messageId: 'mm_2', accountId: 'acc_1', from: { name: null, email: 'jan@b.test' }, subject: null },
        { messageId: 'mm_3', accountId: 'acc_1', from: { email: 'x@b.test' }, subject: 'Third' },
      ],
    });
    const list = items();
    expect(list.map((item) => item.key)).toEqual(['agent:msg_1', 'mail:mm_1', 'mail:mm_2', 'approval:agt_9']);
    expect(list[1]).toMatchObject({
      title: 'Mirjam Bakker is waiting for an answer',
      source: 'Kitchen?, with a draft answer',
      href: '/weldmail/acc_1/inbox/mm_1',
    });
    expect(list[2]).toMatchObject({ title: 'jan@b.test is waiting for an answer', source: 'No subject, with a draft answer' });
  });

  it('asks for no mail without the permission to read it', () => {
    show({});
    mocks.can.mockReturnValue(false);
    items();
    expect(mocks.drafts).toHaveBeenCalledWith(false);
  });

  it('skips work of a kind this version does not know', () => {
    const newer = work(1);
    show({ work: [{ ...newer, work: { ...newer.work, kind: 'hologram' as 'sheet' } }] });
    expect(items()).toEqual([]);
  });

  it('puts ids in links safely', () => {
    const odd = work(1, 'a/b');
    expect(readyWorkPath(odd)).toBe('/agents/a%2Fb?show=sht_1');
  });
});

describe('the bars beside the first item', () => {
  it('draw the column the finding points in and mark its rows', () => {
    expect(barsOf(work(1).work)).toEqual({ values: [2.1, 6.4], marked: new Set([1]) });
  });

  it('are left out without numbers', () => {
    const plain = { ...work(1).work, preview: [['Name'], ['A'], ['B']], points: [] };
    expect(barsOf(plain)).toBeNull();
    expect(barsOf({ ...plain, preview: undefined })).toBeNull();
  });
});
