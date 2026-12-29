import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyOp, Board, emptySnapshot, type BoardElement } from '@weldsuite/board-engine';
import { MetricsMeasurer } from '@weldsuite/docs-engine';
import { I18nProvider } from '@/lib/i18n/provider';
import { BoardController } from '../editor/model/board-controller';

const records = vi.fn();
const refreshOn = vi.fn();
vi.mock('@/lib/api/use-app-api', () => ({ useAppApi: () => ({ boards: { records } }) }));
vi.mock('@/components/live-blocks/use-live-source', () => ({ useRefreshOnEvents: (topics: string[], refresh: () => void) => refreshOn(topics, refresh) }));
vi.mock('@/components/live-blocks/live-data-block', () => ({
  LiveDataBlock: (props: object) => <pre>{JSON.stringify({ ...props, canChange: 'onSourceChange' in props && !!props.onSourceChange })}</pre>,
}));

import { renderLiveData } from './live-data';
import { useBoardRecords } from './records';

const card = (id: string, kind: 'task' | 'company', ref: string): BoardElement => ({ id, type: 'record', order: `a${id}`, x: 0, y: 0, w: 280, h: 96, record: { kind, id: ref } });

const queries = new QueryClient();
const wrapper = ({ children }: { children: ReactNode }) => (
  <I18nProvider>
    <QueryClientProvider client={queries}>{children}</QueryClientProvider>
  </I18nProvider>
);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('the record cards on a board', () => {
  it('show what this person may see, and are read again when such a record changes', async () => {
    records.mockResolvedValue({ data: { views: { 'task:t1': { title: 'Call Acme', subtitle: '#7', status: 'todo' }, 'company:c1': null } } });
    const board = Board.fromSnapshot(emptySnapshot());
    applyOp(board, { type: 'create', elements: [card('1', 'task', 't1'), card('2', 'company', 'c1'), card('3', 'task', 't1')] });
    const c = new BoardController(board, { userId: 'alice', userName: 'Alice', measurer: new MetricsMeasurer() });
    const { result } = renderHook(() => useBoardRecords(c, 'brd_1'), { wrapper });
    await waitFor(() => expect(result.current.record({ kind: 'task', id: 't1' })).toMatchObject({ title: 'Call Acme', subtitle: '#7', status: 'todo' }));
    expect(result.current.record({ kind: 'company', id: 'c1' })).toBeNull();
    // Each record once, however many cards it has.
    expect(records).toHaveBeenCalledWith({ refs: [{ kind: 'company', id: 'c1' }, { kind: 'task', id: 't1' }] });

    const [topics, refresh] = refreshOn.mock.lastCall! as [string[], () => void];
    expect(topics).toEqual(expect.arrayContaining(['company', 'task', 'project_task']));
    records.mockResolvedValue({ data: { views: { 'task:t1': { title: 'Call Acme', subtitle: '#7', status: 'done' } } } });
    refresh();
    await waitFor(() => expect(result.current.record({ kind: 'task', id: 't1' })?.status).toBe('done'));
  });
});

describe('the live data on a board', () => {
  const live = { type: 'crmList', source: 'x' } as const;

  it('has its buttons and another source only while it is used', () => {
    const shown = () => JSON.parse(document.querySelector('pre')!.textContent) as object;
    const { rerender } = render(<>{renderLiveData({ live, active: false, onSourceChange: () => {} })}</>, { wrapper });
    expect(shown()).toEqual({ type: 'crmList', source: 'x', fill: true, hideActions: true, canChange: false });
    rerender(<>{renderLiveData({ live, active: true, onSourceChange: () => {} })}</>);
    expect(shown()).toEqual({ type: 'crmList', source: 'x', fill: true, hideActions: false, canChange: true });
  });
});
