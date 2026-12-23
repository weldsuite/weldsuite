import { describe, it, expect, vi } from 'vitest';
import type { ListMailAccountsQuery, ListResponse } from '@weldsuite/app-api-client';
import type { MailAccountRow } from '@weldsuite/app-api-client/domains/mail-accounts';
import { fetchAllMailAccounts } from './all-mail-accounts';

const row = (id: string) => ({ id }) as MailAccountRow;

/** The API's paging over `ids`: 25 a page unless a limit asks for up to 100. */
function pagedApi(ids: string[]) {
  return vi.fn(async (query: Partial<ListMailAccountsQuery>): Promise<ListResponse<MailAccountRow>> => {
    const start = query.cursor ? ids.indexOf(query.cursor) + 1 : 0;
    const end = start + Math.min(query.limit ?? 25, 100);
    const hasMore = end < ids.length;
    return {
      data: ids.slice(start, end).map(row),
      pagination: { totalCount: ids.length, hasMore, cursor: hasMore ? ids[end - 1] : null },
    };
  });
}

const idsUpTo = (count: number) => Array.from({ length: count }, (_, i) => `mail_${i + 1}`);

describe('fetchAllMailAccounts', () => {
  it('lists every mailbox of a workspace with more than 25', async () => {
    const api = pagedApi(idsUpTo(30));
    const result = await fetchAllMailAccounts(api);
    expect(result.data.map((account) => account.id)).toEqual(idsUpTo(30));
    expect(result.pagination).toEqual({ totalCount: 30, hasMore: false, cursor: null });
    expect(api).toHaveBeenCalledTimes(1);
  });

  it('follows the cursor past 100 mailboxes and keeps the filters on every page', async () => {
    const api = pagedApi(idsUpTo(130));
    const result = await fetchAllMailAccounts(api, { scope: 'manage' });
    expect(result.data).toHaveLength(130);
    expect(api.mock.calls.map(([query]) => query)).toEqual([
      { scope: 'manage', limit: 100, cursor: undefined },
      { scope: 'manage', limit: 100, cursor: 'mail_100' },
    ]);
  });
});
