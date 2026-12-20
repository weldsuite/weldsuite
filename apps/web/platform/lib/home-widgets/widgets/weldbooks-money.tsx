import { Receipt, Wallet } from 'lucide-react';
import { useInfiniteAccountingBills, useInfiniteAccountingInvoices } from '@/hooks/queries/use-accounting-queries';
import { isOpenBill } from '@/lib/weldbooks/list-views';
import { useI18n } from '@/lib/i18n/provider';
import { listWidget, money, shortDate } from '../list-widget';

/** Earliest due date first; rows without one go last. */
function byDue<T extends { dueDate?: string | null }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999'));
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
    return { rows, isLoading: query.isLoading };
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
    const query = useInfiniteAccountingBills();
    const today = new Date().toISOString().slice(0, 10);
    const rows = byDue((query.data?.rows ?? []).filter(isOpenBill))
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
    return { rows, isLoading: query.isLoading };
  },
});
