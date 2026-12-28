import { useState, useMemo } from 'react';
import { ClipboardList } from 'lucide-react';
import { usePermissions } from '@weldsuite/permissions/react';
import { EmptyStateIllustration } from '@/components/entity-list';
import { PanelEntityList } from '@/components/panel-entity-list';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import type { WeldstashPickList } from '@/hooks/queries/use-weldstash-queries';
import { getTranslations } from '@/lib/i18n';
import { buildPickListColumns } from '../config/pick-list-columns';
import { GeneratePickListDialog } from './generate-pick-list-dialog';
import { StartPickingButton } from './start-picking-button';

interface PickListsListProps {
  pickLists: WeldstashPickList[];
  isLoading: boolean;
  error?: Error | null;
  onRetry?: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  onLoadMore?: () => void;
  hasMore?: boolean;
  isFetchingMore?: boolean;
}

export function PickListsList({
  pickLists,
  isLoading,
  error,
  onRetry,
  search,
  onSearchChange,
  onLoadMore,
  hasMore,
  isFetchingMore,
}: Readonly<PickListsListProps>) {
  const t = getTranslations('common').weldstash.pickLists;
  const { open: openObjectPanel } = useObjectPanel();
  useObjectPanelUrlSync('/weldstash/pick-lists');
  const [createOpen, setCreateOpen] = useState(false);
  const { can } = usePermissions();
  const createAction = can('weldstash:picklists:create')
    ? { label: t.newPickList, onClick: () => setCreateOpen(true) }
    : undefined;
  const columns = useMemo(
    () => [
      ...buildPickListColumns(),
      {
        id: 'actions',
        header: '',
        // A second line of the row (when there is a button) until the list has room for it beside the columns.
        width:
          'order-last basis-full empty:hidden @[970px]/list:empty:block @[970px]/list:order-none @[970px]/list:w-[190px] @[970px]/list:shrink-0 @[970px]/list:basis-auto @[970px]/list:text-right',
        headerClassName: 'hidden @[970px]/list:block',
        render: (row: WeldstashPickList) => <StartPickingButton pickListId={row.id} status={row.status} />,
      },
    ],
    [],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return pickLists;
    return pickLists.filter(
      (row) =>
        row.pickListNumber.toLowerCase().includes(q) ||
        (row.assignedToName ?? '').toLowerCase().includes(q) ||
        row.status.toLowerCase().includes(q),
    );
  }, [pickLists, search]);

  return (
    <>
      <PanelEntityList<WeldstashPickList>
        items={filtered}
        isLoading={isLoading}
        error={error}
        onRetry={onRetry}
        columns={columns}
        onRowClick={(row) => openObjectPanel({ type: 'pick-list', id: row.id })}
        objectPanel={{ type: 'pick-list' }}
        rowClassName="flex-wrap @[970px]/list:flex-nowrap"
        searchQuery={search}
        onSearchChange={onSearchChange}
        searchPlaceholder={t.searchPlaceholder}
        createButton={createAction}
        hasMore={hasMore}
        isLoadingMore={isFetchingMore}
        onLoadMore={onLoadMore}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <ClipboardList className="h-10 w-10 text-muted-foreground/60" strokeWidth={1.5} />
            </EmptyStateIllustration>
          ),
          title: t.empty,
          description: t.searchPlaceholder,
          action: createAction,
        }}
      />
      {createOpen && <GeneratePickListDialog open={createOpen} onOpenChange={setCreateOpen} />}
    </>
  );
}
