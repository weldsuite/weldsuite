import type { ListMailAccountsQuery, ListResponse } from '@weldsuite/app-api-client';
import type { MailAccountRow } from '@weldsuite/app-api-client/domains/mail-accounts';
import { fetchAllPages } from '@/lib/api/cursor-paging';

/** The most the API gives per page; without a limit it answers 25. */
const MAIL_ACCOUNTS_PAGE_SIZE = 100;

/**
 * Every mailbox `fetchPage` can list, as one page. The mailbox switcher, the
 * From picker and the settings that pick mailboxes show the whole list, so a
 * first page alone would hide the oldest ones.
 *
 * Everything that fills `mailKeys.accounts()` goes through here: one caller
 * caching a single page would hide them again for all the others.
 */
export async function fetchAllMailAccounts(
  fetchPage: (query: Partial<ListMailAccountsQuery>) => Promise<ListResponse<MailAccountRow>>,
  filters: Partial<Omit<ListMailAccountsQuery, 'limit' | 'cursor'>> = {},
): Promise<ListResponse<MailAccountRow>> {
  const { data, totalCount } = await fetchAllPages<MailAccountRow>((cursor) =>
    fetchPage({ ...filters, limit: MAIL_ACCOUNTS_PAGE_SIZE, cursor }),
  );
  return { data, pagination: { totalCount, hasMore: false, cursor: null } };
}
