/**
 * Invoices from a `show_invoices` spec, drawn with WeldBooks' own list row
 * (`WeldbooksListRow`) and cells, as the WeldBooks dashboard draws its short
 * lists: the number, the total and the status chip, and in a wider chat who
 * it is for and when it is due. Amounts and dates are written as WeldBooks
 * writes them. A row with an id opens the invoice; one without asks about it.
 */

import type { InvoiceItem, InvoicesVisual } from '@weldsuite/app-api-client/schemas/chat-visuals';
import { WeldbooksListRow } from '@/components/accounting/weldbooks-entity-list';
import { ContactCell, RowAmount, RowDate, RowTitle, StatusChip } from '@/components/accounting/weldbooks-row-cells';
import type { ColumnDef } from '@/components/entity-list';
import { useObjectPanel } from '@/components/object-panel/use-object-panel';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import { useChatVisualActions } from './visual-actions-context';

/** WeldBooks' invoice statuses, the keys of its status labels and chip tones. */
export type InvoiceStatusKey = 'draft' | 'sent' | 'finalized' | 'paid' | 'overdue' | 'partial' | 'cancelled' | 'uncollectible';

export interface InvoiceListLabels {
  /** WeldBooks' own status names (`accounting.statusLabels.invoice`). */
  status: Record<InvoiceStatusKey, string>;
  askAbout: (label: string) => string;
}

/** The statuses the AI may pass, by the words WeldBooks and the model use for them. */
function statusKey(status: string | undefined): InvoiceStatusKey | null {
  const word = status?.toLowerCase().replace(/[\s-]+/g, '_') ?? '';
  if (word === 'draft' || word === 'concept') return 'draft';
  if (word === 'sent' || word === 'open' || word === 'unpaid' || word === 'outstanding' || word === 'due') return 'sent';
  if (word === 'finalized' || word === 'finalised' || word === 'issued') return 'finalized';
  if (word === 'paid') return 'paid';
  if (word === 'overdue' || word === 'late') return 'overdue';
  if (word === 'partial' || word === 'partially_paid' || word === 'part_paid') return 'partial';
  if (word === 'cancelled' || word === 'canceled' || word === 'void' || word === 'voided' || word === 'credited') return 'cancelled';
  if (word === 'uncollectible') return 'uncollectible';
  return null;
}

interface Row {
  id: string;
  invoice: InvoiceItem;
}

interface VisualInvoicesProps {
  visual: InvoicesVisual;
  labels: InvoiceListLabels;
  onAsk?: (label: string, value?: string) => void;
}

export function VisualInvoices({ visual, labels, onAsk }: Readonly<VisualInvoicesProps>) {
  const { formatMoney, formatDate } = useWeldbooksFormat();
  const { open: openPanel } = useObjectPanel();
  const { sampleRecords = false } = useChatVisualActions();
  // A sample in the gallery opens nothing: there is no such invoice.
  const opens = (invoice: InvoiceItem) => !sampleRecords && Boolean(invoice.id);
  const rows: Row[] = visual.items.map((invoice, i) => ({ id: `${invoice.id ?? invoice.number}:${i}`, invoice }));
  const hasContact = visual.items.some((invoice) => invoice.customer);
  const hasDue = visual.items.some((invoice) => invoice.dueDate);
  const hasStatus = visual.items.some((invoice) => invoice.status);

  // The columns of WeldBooks' invoice list: the number keeps the room, and who and when come in as the chat widens.
  const columns: ColumnDef<Row>[] = [
    {
      id: 'number',
      header: '',
      width: 'min-w-0 flex-1 gap-2',
      render: ({ invoice }) => <RowTitle>{invoice.number}</RowTitle>,
    },
    ...(hasContact
      ? [
          {
            id: 'contact',
            header: '',
            width: 'hidden shrink-0 @xl/list:flex w-[140px]',
            render: ({ invoice }) => <ContactCell name={invoice.customer} />,
          } satisfies ColumnDef<Row>,
        ]
      : []),
    ...(hasDue
      ? [
          {
            id: 'dueDate',
            header: '',
            width: 'hidden shrink-0 @3xl/list:flex w-[110px]',
            render: ({ invoice }) => <RowDate>{formatDate(invoice.dueDate)}</RowDate>,
          } satisfies ColumnDef<Row>,
        ]
      : []),
    {
      id: 'total',
      header: '',
      width: 'shrink-0 w-[84px] @2xl/list:w-[110px]',
      render: ({ invoice }) => <RowAmount>{formatMoney(invoice.amount, invoice.currency)}</RowAmount>,
    },
    ...(hasStatus
      ? [
          {
            id: 'status',
            header: '',
            width: 'shrink-0 w-[72px] @2xl/list:w-[110px]',
            render: ({ invoice }) => {
              const key = statusKey(invoice.status);
              if (!invoice.status) return null;
              return <StatusChip status={key ?? invoice.status}>{key ? labels.status[key] : invoice.status}</StatusChip>;
            },
          } satisfies ColumnDef<Row>,
        ]
      : []),
  ];

  const open = ({ invoice }: Row) => {
    if (opens(invoice) && invoice.id) openPanel({ type: 'invoice', id: invoice.id });
    else onAsk?.(invoice.number, formatMoney(invoice.amount, invoice.currency));
  };
  const acts = (row: Row) => opens(row.invoice) || Boolean(onAsk);

  return (
    // A box of rows as the dashboard has it: the last row drops its divider, so the card's edge is one line.
    <div className="@container/list min-w-0 [&>*:last-child]:border-b-0">
      {rows.map((row) => (
        <WeldbooksListRow
          key={row.id}
          item={row}
          columns={columns}
          onRowClick={acts(row) ? open : undefined}
          getRowLabel={(r) => (opens(r.invoice) ? r.invoice.number : labels.askAbout(r.invoice.number))}
        />
      ))}
    </div>
  );
}
