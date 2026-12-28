import { Badge } from '@weldsuite/ui/components/badge';
import type { ColumnDef } from '@/components/panel-entity-list';
import type { WeldstashPickList } from '@/hooks/queries/use-weldstash-queries';
import { NarrowDetails, labelled } from '@/app/weldstash/components/narrow-details';
import { pickListStatusLabel } from '@/app/weldstash/pick-lists/lib/pick-list-status';
import { getTranslations } from '@/lib/i18n';

export function buildPickListColumns(): ColumnDef<WeldstashPickList>[] {
  const t = getTranslations('common').weldstash.pickLists;
  return [
    {
      id: 'number',
      header: t.colNumber,
      width: 'flex-1 min-w-[80px] @[768px]/list:w-[150px] @[768px]/list:flex-none',
      render: (row) => (
        <>
          <span className="font-medium truncate block">{row.pickListNumber}</span>
          <NarrowDetails
            items={[
              labelled(t.colProgress, `${row.pickedItems ?? 0}/${row.totalItems ?? 0}`),
              row.assignedToName || row.assignedTo,
            ]}
          />
        </>
      ),
    },
    {
      id: 'status',
      header: t.colStatus,
      width: 'w-[100px] shrink-0 @[768px]/list:w-[130px]',
      render: (row) => (
        <Badge variant="outline">{pickListStatusLabel(row.status)}</Badge>
      ),
    },
    {
      id: 'progress',
      header: t.colProgress,
      width: 'w-[90px] shrink-0 hidden @[768px]/list:block',
      render: (row) => (
        <span className="text-muted-foreground">
          {row.pickedItems ?? 0}/{row.totalItems ?? 0}
        </span>
      ),
    },
    {
      id: 'assignee',
      header: t.colAssignee,
      width: 'flex-1 min-w-[140px] hidden @[768px]/list:block',
      render: (row) => (
        <span className="text-muted-foreground truncate block">{row.assignedToName || row.assignedTo || '—'}</span>
      ),
    },
    {
      id: 'orders',
      header: t.colOrders,
      width: 'w-[80px] shrink-0 hidden @[768px]/list:block',
      render: (row) => <span className="text-muted-foreground">{row.orderIds?.length ?? row.orderCount ?? 0}</span>,
    },
  ];
}
