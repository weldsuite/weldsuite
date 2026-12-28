import { useEffect } from 'react';
import { Receipt, Wallet } from 'lucide-react';
import { useInfiniteAccountingBills, useInfiniteAccountingInvoices } from '@/hooks/queries/use-accounting-queries';
import { OPEN_BILL_STATUS_LIST } from '@/lib/weldbooks/list-views';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, money, shortDate } from '../list-widget';

/** Earliest due date first; rows without one go last. */
export function byDue<T extends { dueDate?: string | null }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
}

/** The most rows a list is read to: every open item of an ordinary workspace. */
export const MAX_ROWS = 500;

interface PagedList {
  data?: { rows: readonly unknown[] };
  hasNextPage: boolean;
  isFetchingNextPage: boolean;
  /** The last next-page request failed (after its retries). */
  isFetchNextPageError: boolean;
  fetchNextPage: () => unknown;
}

/**
 * The lists come newest issue date first, a page at a time; the widgets sort
 * by due date. So keep asking for the next page until the list ends (or
 * `MAX_ROWS`), and the oldest open items, due first, are among the rows. A
 * page that fails stops it: the widget shows what it has rather than asking
 * again for as long as the page is open.
 */
export function useEveryPage({ data, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage }: PagedList): void {
  const loaded = data?.rows.length ?? 0;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isFetchNextPageError && loaded < MAX_ROWS) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isFetchNextPageError, loaded, fetchNextPage]);
}

/**
 * Overdue sales invoices of the WeldBooks entity in use (the workspace's
 * default one until another is picked in WeldBooks), the longest overdue first.
 */
export const weldbooksOverdueWidget = listWidget({
  id: 'weldbooks-overdue',
  module: 'weldbooks',
  icon: Receipt,
  emptyKind: 'invoices-overdue',
  columns: (h) => ({ title: h.customer, status: h.due, meta: h.amount }),
  useRows: (maxCount) => {
    const { t } = useI18n();
    const query = useInfiniteAccountingInvoices({ type: 'invoice', overdue: 'true' });
    useEveryPage(query);
    const rows = byDue(query.data?.rows ?? [])
      .slice(0, maxCount)
      .map((inv) => ({
        id: inv.id,
        title: inv.contactName || t.weldsuiteHome.cards.untitled,
        subtitle: inv.invoiceNumber ?? undefined,
        status: { label: shortDate(inv.dueDate), tone: 'danger' as const },
        meta: money(inv.balanceDue ?? inv.total, inv.currency),
        href: `/weldbooks/invoices?stack=invoice:${inv.id}`,
      }));
    return { rows, isLoading: query.isLoading, isError: query.isError };
  },
});

/** Open purchase bills, the first one due on top. */
export const weldbooksBillsWidget = listWidget({
  id: 'weldbooks-bills',
  module: 'weldbooks',
  icon: Wallet,
  emptyKind: 'bills',
  columns: (h) => ({ title: h.supplier, status: h.due, meta: h.amount }),
  useRows: (maxCount) => {
    const { t } = useI18n();
    // The server filters on one status at a time: one list per open status.
    const [approvedStatus, partialStatus, overdueStatus] = OPEN_BILL_STATUS_LIST;
    const approved = useInfiniteAccountingBills({ status: approvedStatus });
    const partial = useInfiniteAccountingBills({ status: partialStatus });
    const overdue = useInfiniteAccountingBills({ status: overdueStatus });
    useEveryPage(approved);
    useEveryPage(partial);
    useEveryPage(overdue);
    const queries = [approved, partial, overdue];
    const today = new Date().toISOString().slice(0, 10);
    const rows = byDue(queries.flatMap((query) => query.data?.rows ?? []))
      .slice(0, maxCount)
      .map((bill) => ({
        id: bill.id,
        title: bill.contactName || t.weldsuiteHome.cards.untitled,
        subtitle: bill.billNumber ?? undefined,
        status: {
          label: shortDate(bill.dueDate),
          tone: bill.dueDate && bill.dueDate < today ? ('danger' as const) : ('neutral' as const),
        },
        meta: money(bill.balanceDue ?? bill.total, bill.currency),
        href: `/weldbooks/bills?stack=bill:${bill.id}`,
      }));
    return { rows, isLoading: queries.some((query) => query.isLoading), isError: queries.some((query) => query.isError) };
  },
});
