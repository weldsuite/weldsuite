import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from '@/lib/router';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { getTranslations } from '@/lib/i18n';
import type { TranslationNamespaces } from '@/lib/i18n';
import { CallPeopleSkeleton } from '../skeletons';
import {
  EntityGrid,
  type EntityGridConfig,
  type EntityGridActions,
  type GridPaginationState,
  type GridColumnDef,
} from '@/components/entity-grid';
import {
  User,
  Mail,
  Phone,
  Smartphone,
  Briefcase,
  Calendar,
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Clock,
} from 'lucide-react';
import type { ContactCallStats } from '@weldsuite/app-api-client/schemas/call-intelligence';
import { useInfinitePeople, type ListPeopleQuery, type Person } from '@/hooks/queries/use-people-queries';
import { useContactCallStats } from '@/hooks/queries/use-voip-calls-queries';
import { QuickAddPersonDialog } from '@/app/weldcrm/people/components/quick-add-person-dialog';
import { useCall } from '@/contexts/call-context';
import { WeldCallGate } from '../components/weldcall-gate';
import { formatCallDuration } from '../call-history-list';

const pageSize = 50;

/** A person plus their WeldCall stats (undefined until those have loaded). */
type CallPerson = Person & { callStats?: ContactCallStats };

function getPrimaryPhone(person: CallPerson): string | undefined {
  return person.directPhone?.trim() || person.mobilePhone?.trim() || undefined;
}

function getPersonInitials(person: CallPerson): string {
  const parts = person.displayName.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0]!.charAt(0) + parts[parts.length - 1]!.charAt(0)).toUpperCase();
  return person.displayName.charAt(0).toUpperCase();
}

// Column ids double as the server-side sort keys of GET /people. The call-stat
// columns come from GET /calls/contact-stats and aren't sortable server-side.
function buildCallPeopleColumns(tc: TranslationNamespaces['weldmeet']['weldcall']['people']): GridColumnDef<CallPerson>[] {
  return [
    {
      id: 'name',
      name: tc.columns.name,
      type: 'company',
      width: 250,
      icon: User,
      visible: true,
      editable: false,
      sortable: true,
      getValue: (p) => p.displayName,
    },
    {
      id: 'directPhone',
      name: tc.columns.directPhone,
      type: 'phone',
      width: 170,
      icon: Phone,
      visible: true,
      editable: false,
      sortable: true,
      getValue: (p) => p.directPhone ?? '',
    },
    {
      id: 'mobilePhone',
      name: tc.columns.mobilePhone,
      type: 'phone',
      width: 170,
      icon: Smartphone,
      visible: true,
      editable: false,
      sortable: true,
      getValue: (p) => p.mobilePhone ?? '',
    },
    {
      id: 'email',
      name: tc.columns.email,
      type: 'email',
      width: 220,
      icon: Mail,
      visible: true,
      editable: false,
      sortable: true,
      getValue: (p) => p.email ?? '',
    },
    {
      id: 'title',
      name: tc.columns.jobTitle,
      type: 'text',
      width: 180,
      icon: Briefcase,
      visible: true,
      editable: false,
      sortable: true,
      getValue: (p) => p.title ?? '',
    },
    {
      id: 'lastContactedAt',
      name: tc.columns.lastContacted,
      type: 'date',
      width: 150,
      icon: Calendar,
      visible: true,
      editable: false,
      sortable: true,
      getValue: (p) => p.lastContactedAt ?? null,
    },
    {
      id: 'callCount',
      name: tc.columns.calls,
      type: 'number',
      width: 110,
      icon: PhoneCall,
      visible: true,
      editable: false,
      sortable: false,
      getValue: (p) => p.callStats?.totalCalls ?? null,
    },
    {
      id: 'inboundCalls',
      name: tc.columns.inbound,
      type: 'number',
      width: 110,
      icon: PhoneIncoming,
      visible: true,
      editable: false,
      sortable: false,
      getValue: (p) => p.callStats?.inboundCalls ?? null,
    },
    {
      id: 'outboundCalls',
      name: tc.columns.outbound,
      type: 'number',
      width: 110,
      icon: PhoneOutgoing,
      visible: true,
      editable: false,
      sortable: false,
      getValue: (p) => p.callStats?.outboundCalls ?? null,
    },
    {
      id: 'callTime',
      name: tc.columns.totalTime,
      type: 'text',
      width: 130,
      icon: Clock,
      visible: true,
      editable: false,
      sortable: false,
      getValue: (p) => (p.callStats ? formatCallDuration(p.callStats.totalDuration) : ''),
    },
    {
      id: 'lastCallAt',
      name: tc.columns.lastCall,
      type: 'date',
      width: 150,
      icon: Calendar,
      visible: true,
      editable: false,
      sortable: false,
      getValue: (p) => p.callStats?.lastCallAt ?? null,
    },
    {
      id: 'createdAt',
      name: tc.columns.added,
      type: 'date',
      width: 140,
      icon: Calendar,
      visible: false,
      editable: false,
      sortable: true,
      getValue: (p) => p.createdAt,
    },
  ];
}

function CallPeopleContent() {
  const { setIsDialerOpen, setInitialDialerNumber } = useCall();
  const t = getTranslations('weldmeet');
  const tc = t.weldcall.people;
  useBreadcrumbs([{ label: 'WeldCall', href: '/weldcall' }, { label: getTranslations('navigation').moduleSidebar.weldcall.people }]);
  const [isQuickAddOpen, setIsQuickAddOpen] = useState(false);

  const searchParams = useSearchParams();
  const search = searchParams.get('search') || undefined;
  const sort = searchParams.get('sort') || undefined;
  const sortDir = (searchParams.get('sortDir') as 'asc' | 'desc' | null) || undefined;

  // CRM people that can actually be dialled. Mail/helpdesk identities
  // (inCrm=false) stay out, same as the WeldCRM People grid.
  const filters: Omit<ListPeopleQuery, 'cursor'> = useMemo(() => {
    const f: Omit<ListPeopleQuery, 'cursor'> = { limit: pageSize, inCrm: true, hasPhone: true };
    if (search) f.search = search;
    if (sort) {
      f.sort = sort;
      if (sortDir) f.sortDir = sortDir;
    }
    return f;
  }, [search, sort, sortDir]);

  const {
    data: infiniteData,
    isLoading,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
  } = useInfinitePeople(filters);

  // One stats request per loaded page, so scrolling only fetches the new page.
  const idBatches = useMemo(
    () => infiniteData?.pages.map((page) => (page.data ?? []).map((p) => p.id)) ?? [],
    [infiniteData],
  );
  const callStats = useContactCallStats(idBatches);

  const people: CallPerson[] = useMemo(
    () =>
      infiniteData?.pages.flatMap((page) =>
        (page.data ?? []).map((p) => ({ ...p, callStats: callStats.get(p.id) })),
      ) ?? [],
    [infiniteData, callStats],
  );
  const totalCount = infiniteData?.pages[0]?.pagination?.totalCount ?? 0;

  const handleLoadMore = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  const callPeopleGridConfig: EntityGridConfig<CallPerson> = useMemo(() => ({
    entityName: tc.entityName,
    // Key from when this page was Contacts; kept so saved column layouts survive.
    gridViewName: 'weldcall-contact',
    entityNamePlural: tc.entityNamePlural,
    statusNoun: 'people',
    // The list holds only people with a phone number, not every person.
    emptyTitle: tc.emptyTitle,
    emptyHint: tc.emptyHint,
    columns: buildCallPeopleColumns(tc),
    getEntityId: (p) => p.id,
    getEntityName: (p) => p.displayName,
    getEntityInitials: getPersonInitials,
    getEntityAvatar: (p) => p.avatarUrl ?? undefined,
    allowCustomColumns: false,
    enableCalculations: false,
    enableInlineEditing: false,
    enableRowSelection: false,
    enableExport: false,
    enableImport: false,
  }), [tc]);

  const pagination: GridPaginationState = {
    page: 1,
    pageSize,
    totalCount,
    totalPages: 1,
    hasMore: !!hasNextPage,
  };

  const actions: EntityGridActions<CallPerson> = useMemo(
    () => ({
      onUpdateEntity: () => Promise.resolve({ success: true }),
      onDeleteEntity: () => Promise.resolve({ success: true }),
      onRowClick: (person) => {
        const phone = getPrimaryPhone(person);
        if (!phone) return;
        setInitialDialerNumber(phone);
        setIsDialerOpen(true);
      },
      onCreateEntity: () => setIsQuickAddOpen(true),
    }),
    [setIsDialerOpen, setInitialDialerNumber],
  );

  if (isLoading) return <CallPeopleSkeleton />;
  if (isError && !infiniteData) {
    return (
      <div className="p-4">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-4rem)]">
      <EntityGrid
        config={callPeopleGridConfig}
        actions={actions}
        entities={people}
        pagination={pagination}
        searchParams={{ search, sort, sortDir }}
        onLoadMore={handleLoadMore}
        hasMore={!!hasNextPage}
        isFetchingMore={isFetchingNextPage}
      />
      <QuickAddPersonDialog open={isQuickAddOpen} onOpenChange={setIsQuickAddOpen} />
    </div>
  );
}

export default function CallPeoplePage() {
  return (
    <WeldCallGate fallback={<CallPeopleSkeleton />}>
      <CallPeopleContent />
    </WeldCallGate>
  );
}
