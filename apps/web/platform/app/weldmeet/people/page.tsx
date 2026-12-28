import { useCallback, useMemo } from 'react';
import { EntityGridSkeleton } from '@/components/entity-grid/components/grid-skeleton';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { getTranslations } from '@/lib/i18n';
import {
  EntityGrid,
  type EntityGridActions,
  type GridPaginationState,
} from '@/components/entity-grid';
import { useInfinitePeople, type Person } from '@/hooks/queries/use-people-queries';
import {
  personGridConfig,
  personColumns,
} from '@/app/weldcrm/people/config/person-grid-config';
import {
  useObjectPanel,
  useObjectPanelUrlSync,
} from '@/components/object-panel';

const pageSize = 50;

export default function MeetPeoplePage() {
  const navLabels = getTranslations('navigation').moduleSidebar.weldmeet;
  useBreadcrumbs([{ label: 'WeldMeet', href: '/weldmeet' }, { label: navLabels.people }]);
  const {
    data: infiniteData,
    isLoading,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfinitePeople({ limit: pageSize });

  const people = useMemo(
    () => infiniteData?.pages.flatMap((page) => page.data ?? []) ?? [],
    [infiniteData],
  );

  const totalCount = infiniteData?.pages[0]?.pagination?.totalCount ?? 0;

  useObjectPanelUrlSync('/weldmeet/people');
  const { open: openObjectPanel } = useObjectPanel();

  const handleLoadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) {
      fetchNextPage();
    }
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const gridConfig = useMemo(
    () => ({
      ...personGridConfig,
      gridViewName: 'weldmeet-person',
      columns: personColumns,
      allowCustomColumns: false,
      enableInlineEditing: false,
      enableExport: false,
      enableImport: false,
    }),
    [],
  );

  const actions: EntityGridActions<Person> = useMemo(
    () => ({
      onUpdateEntity: () => Promise.resolve({ success: true }),
      onDeleteEntity: () => Promise.resolve({ success: true }),
      onRowClick: (person) => {
        openObjectPanel({ type: 'person', id: person.id });
      },
    }),
    [openObjectPanel],
  );

  const pagination: GridPaginationState = {
    page: 1,
    pageSize,
    totalCount,
    totalPages: 1,
    hasMore: !!hasNextPage,
  };

  if (isLoading) {
    return <EntityGridSkeleton />;
  }

  return (
    <div className="h-[calc(100vh-4rem)]">
      <EntityGrid
        config={gridConfig}
        actions={actions}
        entities={people}
        pagination={pagination}
        onLoadMore={handleLoadMore}
        hasMore={!!hasNextPage}
        isFetchingMore={isFetchingNextPage}
        objectPanel={{ type: 'person' }}
      />
    </div>
  );
}
