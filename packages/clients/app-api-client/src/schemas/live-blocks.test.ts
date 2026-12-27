import { describe, expect, it, vi } from 'vitest';
import { createLiveBlocksApi } from '../domains/live-blocks';
import type { ClientApi } from '../types';
import { parseLiveBlockRef, serializeLiveBlockRef, type LiveBlockRef } from './live-blocks';

describe('live block references', () => {
  it.each<LiveBlockRef>([
    { kind: 'crm_list', listId: 'lst_1' },
    { kind: 'panel_chart', reportId: 'rep_1' },
    { kind: 'sheet_table', sheetId: 'sht_1', sourceId: 'src_1' },
    { kind: 'object_list', slug: 'assets' },
  ])('reads back what it stored: $kind', (ref) => {
    expect(parseLiveBlockRef(serializeLiveBlockRef(ref))).toEqual(ref);
  });

  it.each(['', '{', 'null', '{"kind":"from_the_future","id":"x"}', '{"kind":"crm_list"}', '{"kind":"crm_list","listId":""}'])(
    'answers null for %j',
    (stored) => {
      expect(parseLiveBlockRef(stored)).toBeNull();
    },
  );

  it('keeps nothing but the reference', () => {
    const stored = JSON.stringify({ kind: 'crm_list', listId: 'lst_1', title: 'Key accounts', rows: [1] });
    expect(parseLiveBlockRef(stored)).toEqual({ kind: 'crm_list', listId: 'lst_1' });
  });
});

describe('createLiveBlocksApi', () => {
  it('reads each source from its own module', async () => {
    const get = vi.fn().mockResolvedValue({ data: {} });
    const api = createLiveBlocksApi({ get } as unknown as ClientApi);
    await api.crmList('a/b');
    await api.sheetTable('sht_1', 'src_1', 10);
    expect(get.mock.calls.map(([path]) => path)).toEqual([
      '/lists/a%2Fb/records?limit=50',
      '/sheets/sht_1/data-sources/src_1/records?limit=10',
    ]);
  });
});
