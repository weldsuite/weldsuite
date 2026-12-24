import { describe, expect, it, vi } from 'vitest';
import type { UnifiedFile } from '@/lib/api/domains/welddrive';
import { fetchEveryPage } from './use-drive-queries';

const files = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ id: `f${from + i}`, source: 'drive' }) as UnifiedFile);

const page = (data: UnifiedFile[], totalPages: number, number: number) => ({
  success: true,
  data,
  pagination: { page: number, pageSize: 2, totalCount: 9, totalPages, hasMore: number < totalPages },
});

describe('fetchEveryPage', () => {
  it('asks once when the first page is all there is', async () => {
    const fetchPage = vi.fn(async (n: number) => page(files(1, 2), 1, n));
    expect((await fetchEveryPage(fetchPage)).data).toHaveLength(2);
    expect(fetchPage).toHaveBeenCalledTimes(1);
  });

  it('joins every page in order', async () => {
    const all = files(1, 13);
    const fetchPage = vi.fn(async (n: number) => page(all.slice((n - 1) * 2, n * 2), 7, n));
    const result = await fetchEveryPage(fetchPage);
    expect(result.data.map((f) => f.id)).toEqual(all.map((f) => f.id));
    expect(result.pagination.hasMore).toBe(false);
    expect(fetchPage).toHaveBeenCalledTimes(7);
  });

  it('lists a file once when it moved to the next page meanwhile', async () => {
    const fetchPage = async (n: number) => page(n === 1 ? files(1, 2) : files(2, 3), 2, n);
    expect((await fetchEveryPage(fetchPage)).data.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
  });

  it('fails as a whole when a page fails, rather than showing a cut-off list', async () => {
    const fetchPage = async (n: number) => {
      if (n === 2) throw new Error('boom');
      return page(files(1, 2), 3, n);
    };
    await expect(fetchEveryPage(fetchPage)).rejects.toThrow('boom');
  });
});
