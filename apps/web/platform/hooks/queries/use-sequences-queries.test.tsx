import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const client = {
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  delete: vi.fn(),
};
vi.mock('@/lib/api/use-app-api', () => ({
  useAppApiClient: () => ({ getClient: async () => client }),
}));

const idleInterval = vi.fn((..._args: unknown[]): number | false => false);
vi.mock('@/hooks/use-user-idle', () => ({
  useIdleAwareRefetchInterval: (...args: unknown[]) => idleInterval(...args),
}));

import { workflowEditorKeys } from '@/hooks/use-workflow-editor-data';
import {
  sequenceKeys,
  invalidateSequence,
  useSequences,
  useAllSequences,
  useSequence,
  useSequenceEnrollments,
  useEnrollCustomers,
  usePauseEnrollment,
  useResumeEnrollment,
  useUnenrollCustomer,
  useLaunchSequence,
  useStartSequence,
  useResumeSequence,
  usePauseSequence,
} from './use-sequences-queries';

function setup() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const invalidate = vi.spyOn(qc, 'invalidateQueries');
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return { qc, invalidate, wrapper };
}

const invalidatedKeys = (spy: ReturnType<typeof setup>['invalidate']) =>
  spy.mock.calls.map((call) => (call[0] as { queryKey: unknown }).queryKey);

beforeEach(() => {
  client.get.mockReset();
  client.post.mockReset();
  client.patch.mockReset();
  client.delete.mockReset();
  idleInterval.mockClear();
  idleInterval.mockReturnValue(false);
});

describe('sequenceKeys', () => {
  it('puts every enrollments query of a sequence under one prefix', () => {
    const prefix = sequenceKeys.enrollmentsAll('seq_1');
    expect(sequenceKeys.enrollments('seq_1', { limit: 25 }).slice(0, prefix.length)).toEqual([...prefix]);
    expect(sequenceKeys.enrollments('seq_1')).toEqual([...prefix, {}]);
    expect(sequenceKeys.enrollments('seq_2')).not.toEqual(sequenceKeys.enrollments('seq_1'));
    expect(sequenceKeys.list({ search: 'a' })).toEqual([...sequenceKeys.lists(), { search: 'a' }]);
    expect(sequenceKeys.customerSequences('c1')).toEqual(['sequences', 'customer', 'c1']);
  });
});

describe('invalidateSequence', () => {
  it('invalidates the enrollments prefix, the detail and every list', async () => {
    const { qc, invalidate } = setup();
    await invalidateSequence(qc, 'seq_1');
    expect(invalidatedKeys(invalidate)).toEqual([
      sequenceKeys.enrollmentsAll('seq_1'),
      sequenceKeys.detail('seq_1'),
      sequenceKeys.lists(),
    ]);
  });
});

describe('queries', () => {
  it('useSequences builds the query string and skips empty filters', async () => {
    client.get.mockResolvedValue({ data: [] });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSequences({ limit: 10, search: '', cursor: 'abc' }), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.get).toHaveBeenCalledWith('/sequences?limit=10&cursor=abc');
  });

  it('useSequences without filters calls the bare path', async () => {
    client.get.mockResolvedValue({ data: [] });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSequences(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.get).toHaveBeenCalledWith('/sequences');
  });

  it('useAllSequences follows the cursor pages with a limit of 100 and merges them', async () => {
    client.get
      .mockResolvedValueOnce({ data: [{ id: 'a' }], pagination: { totalCount: 2, hasMore: true, cursor: 'c2' } })
      .mockResolvedValueOnce({ data: [{ id: 'b' }], pagination: { totalCount: 2, hasMore: false, cursor: null } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useAllSequences(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.get).toHaveBeenNthCalledWith(1, '/sequences?limit=100');
    expect(client.get).toHaveBeenNthCalledWith(2, '/sequences?limit=100&cursor=c2');
    expect(result.current.data).toEqual({
      data: [{ id: 'a' }, { id: 'b' }],
      pagination: { totalCount: 2, hasMore: false, cursor: null },
    });
  });

  it('useSequence fetches the detail, and not without an id or when disabled', async () => {
    client.get.mockResolvedValue({ data: { id: 'seq_1' } });
    const { wrapper } = setup();
    const { result } = renderHook(() => useSequence('seq_1'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.get).toHaveBeenCalledWith('/sequences/seq_1');

    client.get.mockClear();
    renderHook(() => useSequence(''), { wrapper });
    renderHook(() => useSequence('seq_2', false), { wrapper });
    expect(client.get).not.toHaveBeenCalled();
  });

  it('useSequenceEnrollments fetches a page with its filters', async () => {
    client.get.mockResolvedValue({ data: [], pagination: { totalCount: 0, hasMore: false, cursor: null } });
    const { wrapper } = setup();
    const filters = { limit: 25, cursor: 'c1', status: 'paused', search: 'ann' };
    const { result } = renderHook(() => useSequenceEnrollments('seq_1', filters), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(client.get).toHaveBeenCalledWith('/sequences/seq_1/enrollments?limit=25&cursor=c1&status=paused&search=ann');
  });

  it('useSequenceEnrollments polls through the idle-aware interval only when asked', async () => {
    client.get.mockResolvedValue({ data: [] });
    const { wrapper } = setup();
    renderHook(() => useSequenceEnrollments('seq_1', { limit: 25 }, { poll: true }), { wrapper });
    const [key, interval, options] = idleInterval.mock.calls[0]!;
    expect(key).toEqual(sequenceKeys.enrollments('seq_1', { limit: 25 }));
    expect(interval).toBe(15_000);
    expect(options).toEqual({ active: true });

    idleInterval.mockClear();
    renderHook(() => useSequenceEnrollments('seq_1', { limit: 25 }), { wrapper });
    expect(idleInterval.mock.calls[0]![2]).toEqual({ active: false });
  });

  it('useSequenceEnrollments does not fetch without a sequence id', () => {
    const { wrapper } = setup();
    renderHook(() => useSequenceEnrollments('', undefined, { poll: true }), { wrapper });
    expect(client.get).not.toHaveBeenCalled();
    expect(idleInterval.mock.calls[0]![2]).toEqual({ active: false });
  });

  it('useSequenceEnrollments keeps the previous rows while the next page loads', async () => {
    let release: (value: unknown) => void = () => {};
    client.get
      .mockResolvedValueOnce({ data: [{ id: 'e1' }] })
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)));
    const { wrapper } = setup();
    const { result, rerender } = renderHook(
      ({ cursor }: { cursor?: string }) => useSequenceEnrollments('seq_1', { limit: 25, cursor }),
      { wrapper, initialProps: { cursor: undefined as string | undefined } },
    );
    await waitFor(() => expect(result.current.data).toEqual({ data: [{ id: 'e1' }] }));
    rerender({ cursor: 'c2' });
    await waitFor(() => expect(client.get).toHaveBeenCalledTimes(2));
    expect(result.current.data).toEqual({ data: [{ id: 'e1' }] });
    expect(result.current.isPlaceholderData).toBe(true);
    await act(async () => release({ data: [{ id: 'e2' }] }));
    await waitFor(() => expect(result.current.data).toEqual({ data: [{ id: 'e2' }] }));
  });
});

describe('mutations that change a sequence', () => {
  it('enroll posts the person ids and invalidates the sequence', async () => {
    client.post.mockResolvedValue({ data: { enrolled: 2 } });
    const { invalidate, wrapper } = setup();
    const { result } = renderHook(() => useEnrollCustomers(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ sequenceId: 'seq_1', personIds: ['p1', 'p2'] });
    });
    expect(client.post).toHaveBeenCalledWith('/sequences/seq_1/enroll', { personIds: ['p1', 'p2'] });
    expect(invalidatedKeys(invalidate)).toContainEqual(sequenceKeys.enrollmentsAll('seq_1'));
  });

  it('pause and resume of one enrollment patch it and invalidate the sequence', async () => {
    client.patch.mockResolvedValue({ data: {} });
    const { invalidate, wrapper } = setup();
    const pause = renderHook(() => usePauseEnrollment(), { wrapper });
    const resume = renderHook(() => useResumeEnrollment(), { wrapper });
    await act(async () => {
      await pause.result.current.mutateAsync({ sequenceId: 'seq_1', enrollmentId: 'en_1' });
      await resume.result.current.mutateAsync({ sequenceId: 'seq_1', enrollmentId: 'en_2' });
    });
    expect(client.patch).toHaveBeenNthCalledWith(1, '/sequences/seq_1/enrollments/en_1/pause', {});
    expect(client.patch).toHaveBeenNthCalledWith(2, '/sequences/seq_1/enrollments/en_2/resume', {});
    const details = invalidatedKeys(invalidate).filter((k) => String(k) === String(sequenceKeys.detail('seq_1')));
    expect(details).toHaveLength(2);
  });

  it('unenroll deletes the enrollment and invalidates the sequence', async () => {
    client.delete.mockResolvedValue(undefined);
    const { invalidate, wrapper } = setup();
    const { result } = renderHook(() => useUnenrollCustomer(), { wrapper });
    let value: unknown;
    await act(async () => {
      value = await result.current.mutateAsync({ sequenceId: 'seq_1', enrollmentId: 'en_1' });
    });
    expect(client.delete).toHaveBeenCalledWith('/sequences/enrollments/en_1');
    expect(value).toEqual({ sequenceId: 'seq_1', enrollmentId: 'en_1' });
    expect(invalidatedKeys(invalidate)).toContainEqual(sequenceKeys.enrollmentsAll('seq_1'));
  });

  it('a failed mutation invalidates nothing', async () => {
    client.post.mockRejectedValue(new Error('nope'));
    const { invalidate, wrapper } = setup();
    const { result } = renderHook(() => useEnrollCustomers(), { wrapper });
    await act(async () => {
      await expect(result.current.mutateAsync({ sequenceId: 'seq_1', personIds: [] })).rejects.toThrow('nope');
    });
    expect(invalidate).not.toHaveBeenCalled();
  });
});

describe('run-state mutations', () => {
  it.each([
    ['launch', useLaunchSequence, '/sequences/seq_1/launch', true],
    ['pause', usePauseSequence, '/sequences/seq_1/pause', true],
    ['resume', useResumeSequence, '/sequences/seq_1/resume', true],
    ['start', useStartSequence, '/sequences/seq_1/start', false],
  ] as const)('%s posts to its endpoint and invalidates the sequence', async (_name, useHook, url, editorToo) => {
    client.post.mockResolvedValue({ data: {} });
    const { invalidate, wrapper } = setup();
    const { result } = renderHook(() => useHook(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync('seq_1');
    });
    expect(client.post).toHaveBeenCalledWith(url, {});
    const keys = invalidatedKeys(invalidate);
    expect(keys).toContainEqual(sequenceKeys.enrollmentsAll('seq_1'));
    expect(keys).toContainEqual(sequenceKeys.detail('seq_1'));
    expect(keys).toContainEqual(sequenceKeys.lists());
    expect(keys.some((k) => String(k) === String(workflowEditorKeys.all))).toBe(editorToo);
  });
});
