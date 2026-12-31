import { describe, expect, it, vi } from 'vitest';
import { ApiDocDirectory } from './api-doc-directory';

describe('ApiDocDirectory', () => {
  const row = (id: string) => ({ id, name: id, createdAt: '2026-12-30T10:00:00Z', updatedAt: '2026-12-30T10:00:00Z', folderId: null, fileId: `file_${id}` });
  const pages: Record<string, unknown> = {
    first: { data: [row('a'), row('b')], pagination: { hasMore: true, cursor: '2' } },
    // "b" moved here because a document was made meanwhile.
    '2': { data: [row('b'), row('c')], pagination: { hasMore: false, cursor: null } },
  };

  it('reads one page for the recent documents, and every page for all of them', async () => {
    const list = vi.fn(({ cursor }: { cursor?: string }) => Promise.resolve(pages[cursor ?? 'first']));
    const directory = new ApiDocDirectory({ list } as never);
    expect((await directory.list()).map((d) => d.id)).toEqual(['a', 'b']);
    expect(list).toHaveBeenCalledTimes(1);
    expect((await directory.list({ every: true })).map((d) => d.id)).toEqual(['a', 'b', 'c']);
    expect(list).toHaveBeenCalledTimes(3);
  });
});
