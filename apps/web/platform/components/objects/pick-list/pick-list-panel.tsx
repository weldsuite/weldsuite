import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { useState } from 'react';
import { Tag } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { isFeatureAvailable } from '@/lib/edition';
import { getTranslations } from '@/lib/i18n';
import { pickLineStatusLabel, pickListStatusLabel } from '@/app/weldstash/pick-lists/lib/pick-list-status';
import { StartPickingButton } from '@/app/weldstash/pick-lists/components/start-picking-button';
import { CreateLabelsDialog } from '@/app/weldstash/shipping/components/create-labels-dialog';
import { useWeldstashPickList, type WeldstashPickList } from '@/hooks/queries/use-weldstash-queries';
import { PickListAssign } from './pick-list-assign';
import {
  SimpleObjectPanel,
  SectionHeader,
  LineItemList,
  type ObjectPanelComponentProps,
} from '@/components/objects/_shared/simple-object-panel';
import { detailsTab } from '@/components/objects/_shared/focused-tabs';

type PickListLine = NonNullable<WeldstashPickList['items']>[number];

function PickListLines({ items }: Readonly<{ items: PickListLine[] }>) {
  return (
    <LineItemList
      items={items}
      getKey={(item) => item.id}
      renderLeft={(item) => (
        <span className="truncate">
          {item.sku ? `${item.sku} · ` : ''}
          {item.name}
        </span>
      )}
      renderRight={(item) => `${item.quantityPicked ?? 0}/${item.quantityRequired} · ${pickLineStatusLabel(item.status)}`}
    />
  );
}

function PickListLabels({ pickListId, status }: Readonly<{ pickListId: string; status: string }>) {
  const tl = getTranslations('weldstash').shipping;
  const [labelsOpen, setLabelsOpen] = useState(false);
  return (
    <div className="space-y-2">
      <SectionHeader>{tl.pickListPanel.title}</SectionHeader>
      <div className="px-4">
        <Button type="button" size="sm" variant="outline" onClick={() => setLabelsOpen(true)}>
          <Tag className="mr-1 size-3.5" aria-hidden="true" />
          {status === 'packed' ? tl.labels.createAction : tl.labels.viewAction}
        </Button>
      </div>
      {labelsOpen ? <CreateLabelsDialog pickListId={pickListId} open onOpenChange={setLabelsOpen} /> : null}
    </div>
  );
}

export function PickListPanel(props: Readonly<ObjectPanelComponentProps>) {
  const t = getTranslations('common').weldstash.pickLists;
  const tp = getTranslations('weldobjects').pickListPanel;
  const { id } = props;
  const { data, isLoading, error } = useWeldstashPickList(id);
  const list = data?.data;
  const { can } = usePermissions();
  const statusLabel = list && pickListStatusLabel(list.status);
  // Carrier labels exist on the Rust editions only, for a packed or shipped list.
  const showLabels = isFeatureAvailable('stash-shipping') && can('weldstash:parcels:read') && ['packed', 'shipped'].includes(list?.status ?? '');

  return (
    <SimpleObjectPanel
      {...props}
      objectType="pick-list"
      isLoading={isLoading}
      hasError={!!error}
      hasData={!!list}
      title={list?.pickListNumber}
      subtitle={statusLabel}
      openHref={list ? `/weldstash/pick-lists?open=${list.id}` : undefined}
      tabs={[detailsTab('Details')]}
      statusBadges={statusLabel && <Badge variant="outline">{statusLabel}</Badge>}
      fields={
        list
          ? [
              { label: t.colAssignee, value: list.assignedToName || list.assignedTo },
              { label: t.colProgress, value: `${list.pickedItems ?? 0}/${list.totalItems ?? 0}` },
              { label: t.colOrders, value: list.orderIds?.join(', ') },
            ]
          : []
      }
      extras={
        list ? (
          <div className="space-y-4 px-4 pb-4">
            <StartPickingButton pickListId={list.id} status={list.status} size="default" />
            {(list.status === 'pending' || list.status === 'assigned') && can('weldstash:picklists:update') ? (
              <PickListAssign key={list.id} pickListId={list.id} assignedTo={list.assignedTo ?? ''} />
            ) : null}
            {showLabels ? <PickListLabels pickListId={list.id} status={list.status} /> : null}
            <SectionHeader>{tp.items}</SectionHeader>
            <PickListLines items={list.items ?? []} />
          </div>
        ) : null
      }
    />
  );
}
