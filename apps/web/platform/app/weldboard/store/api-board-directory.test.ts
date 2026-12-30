import { describe, expect, it, vi } from 'vitest';
import { ApiBoardDirectory } from './api-board-directory';

describe('ApiBoardDirectory', () => {
  const row = (id: string) => ({ id, name: id, createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-30T10:00:00Z', role: 'editor', folderId: 'fld_1', fileId: `file_${id}` });
  const pages: Record<string, unknown> = {
    first: { data: [row('a'), row('b')], pagination: { hasMore: true, cursor: '2' } },
    // "b" moved here because a board was made meanwhile.
    '2': { data: [row('b'), row('c')], pagination: { hasMore: false, cursor: null } },
  };

  it('reads one page for the recent boards, and every page for all of them', async () => {
    const list = vi.fn(({ cursor }: { cursor?: string }) => Promise.resolve(pages[cursor ?? 'first']));
    const directory = new ApiBoardDirectory({ list } as never);
    expect((await directory.list()).map((b) => b.id)).toEqual(['a', 'b']);
    expect(list).toHaveBeenCalledTimes(1);
    const every = await directory.list({ every: true });
    expect(every.map((b) => b.id)).toEqual(['a', 'b', 'c']);
    expect(every[0]).toMatchObject({ role: 'editor', folderId: 'fld_1', fileId: 'file_a' });
    expect(list).toHaveBeenCalledTimes(3);
  });

  it('moves a board to a folder, and back to My Drive', async () => {
    const update = vi.fn().mockResolvedValue({});
    const directory = new ApiBoardDirectory({ update } as never);
    await directory.move('a', 'fld_2');
    await directory.move('a', null);
    expect(update.mock.calls).toEqual([
      ['a', { folderId: 'fld_2' }],
      ['a', { folderId: null }],
    ]);
  });
});
