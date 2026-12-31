/**
 * WeldSign's signature requests: every request on `/weldsign`, and one page per
 * folder (`/weldsign/drafts`, …), each listed in the sidebar. "New request"
 * creates a draft straight away and opens it in the editor, so nothing typed is
 * ever lost.
 */

import { useDeferredValue, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { useCreateIntent } from '@/hooks/use-create-intent';
import type { SignEnvelopeFolder, SignEnvelopeSummary } from '@weldsuite/app-api-client/schemas/weldsign';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { PanelEntityList, type ActiveFilter, type ColumnDef, type FilterConfig, type GroupConfig } from '@/components/panel-entity-list';
import { useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { useCreateSignEnvelope, useDeleteSignEnvelope, useSignEnvelopes } from '@/hooks/queries/use-weldsign-queries';
import { useAllTeamMembers } from '@/hooks/queries/use-team-queries';
import { usePreferredDateTime } from '@/lib/i18n/use-preferred-date-time';
import { useFillFilteredList } from '@/lib/weldbooks/list-views';
import { SignatureIllustration } from './components/empty-illustrations';
import { GroupByMenu, type RequestGrouping } from './components/group-by-menu';
import { EnvelopeStatusBadge } from './components/status-badge';
import { applyRequestFilters, folderToLoad, hasFinishedFilter, statusesOf } from './lib/request-filters';
import { FromTemplateButton } from './templates/from-template';

type HomeStrings = ReturnType<typeof useI18n>['t']['weldsign']['home'];

/** What a page without requests says; a search or filter that matches nothing has its own text (`noResultsState`). */
function emptyCopy(folder: SignEnvelopeFolder, th: HomeStrings) {
  if (folder === 'all') return { title: th.emptyTitle, description: th.emptyDescription, canCreate: true };
  return { ...th.folderEmpty[folder], canCreate: false };
}

/** The Filter button's fields: a status where the page has more than one, the sender, and the day of the last update. */
function useRequestFilters(folder: SignEnvelopeFolder): FilterConfig[] {
  const { t } = useI18n();
  const th = t.weldsign.home;
  // Who can be picked as the sender; without the right to read the team that field is left out.
  const canReadTeam = useCan('team:read');
  const { data: members } = useAllTeamMembers({}, { enabled: canReadTeam });

  return useMemo(() => {
    const statuses = statusesOf(folder);
    const senders = (members ?? [])
      .filter((member) => member.userId)
      .map((member) => ({ value: member.userId, label: member.name || ('email' in member ? member.email : null) || member.userId }));
    return [
      ...(statuses.length > 1
        ? [{ field: 'status', label: th.table.status, options: statuses.map((value) => ({ value, label: t.weldsign.status[value] })) }]
        : []),
      ...(senders.length > 0 ? [{ field: 'sender', label: th.filterSender, searchable: true, options: senders }] : []),
      { field: 'updated', label: th.table.updated, filterType: 'date' as const, options: [] },
    ];
  }, [folder, members, t, th]);
}

/** The groups of the shown requests: by status in the order a request goes through them, or by sender from A to Z. */
function useRequestGroups(grouping: RequestGrouping, folder: SignEnvelopeFolder, requests: SignEnvelopeSummary[]): GroupConfig<SignEnvelopeSummary>[] | undefined {
  const { t } = useI18n();
  return useMemo(() => {
    if (grouping === 'none') return undefined;
    if (grouping === 'status') {
      return statusesOf(folder).map((status, index) => ({
        id: status,
        label: t.weldsign.status[status],
        sortOrder: index,
        filter: (request) => request.status === status,
      }));
    }
    const senders = new Map(requests.map((request) => [request.senderUserId, request.senderName ?? t.weldsign.home.unknownSender]));
    return [...senders]
      .sort(([, a], [, b]) => a.localeCompare(b))
      .map(([userId, name], index) => ({ id: userId, label: name, sortOrder: index, filter: (request) => request.senderUserId === userId }));
  }, [grouping, folder, requests, t]);
}

export default function WeldSignHome({ folder = 'all' }: Readonly<{ folder?: SignEnvelopeFolder }>) {
  const { t, format, plural } = useI18n();
  const th = t.weldsign.home;
  const router = useRouter();
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim());
  const [filters, setFilters] = useState<ActiveFilter[]>([]);
  const [grouping, setGrouping] = useState<RequestGrouping>('none');
  const [deleting, setDeleting] = useState<SignEnvelopeSummary | null>(null);

  const query = useSignEnvelopes(folderToLoad(folder, filters), deferredSearch);
  const requests = useMemo(() => applyRequestFilters(query.envelopes, filters), [query.envelopes, filters]);
  useFillFilteredList({
    active: hasFinishedFilter(filters),
    shown: requests.length,
    // Not while the rows of the previous search or filter are still standing in.
    hasMore: query.hasNextPage && !query.isPlaceholderData,
    isLoadingMore: query.isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
  });
  const filterConfigs = useRequestFilters(folder);
  const groups = useRequestGroups(grouping, folder, requests);
  const create = useCreateSignEnvelope();
  const remove = useDeleteSignEnvelope();
  const canCreate = useCan('sign_envelopes:create');
  const canDelete = useCan('sign_envelopes:delete');

  const open = (envelope: Pick<SignEnvelopeSummary, 'id'>) => router.push(`/weldsign/${envelope.id}`);

  async function newRequest() {
    try {
      open(await create.mutateAsync({ title: th.untitled }));
    } catch {
      toast.error(th.createFailed);
    }
  }

  useCreateIntent(() => void newRequest(), { ready: canCreate });

  async function confirmDelete(envelope: SignEnvelopeSummary) {
    try {
      await remove.mutateAsync(envelope.id);
      toast.success(th.delete.done);
    } catch {
      toast.error(th.delete.failed);
    } finally {
      setDeleting(null);
    }
  }

  const dateFormat = usePreferredDateTime();

  const columns: ColumnDef<SignEnvelopeSummary>[] = [
    {
      id: 'title',
      header: th.table.title,
      width: 'min-w-[160px] flex-1',
      render: (envelope) => <span className="block truncate font-medium">{envelope.title}</span>,
    },
    {
      id: 'status',
      header: th.table.status,
      width: 'w-[120px]',
      render: (envelope) => <EnvelopeStatusBadge status={envelope.status} />,
    },
    {
      id: 'recipients',
      header: th.table.recipients,
      width: 'hidden @2xl/list:block w-[180px] @4xl/list:w-[240px]',
      render: (envelope) => {
        const total = envelope.recipients.signers + envelope.recipients.cc;
        if (total === 0) return <span className="text-sm text-muted-foreground">{th.noRecipients}</span>;
        const extra = total - envelope.recipientPreview.length;
        return (
          <span className="block truncate text-sm">
            {envelope.recipientPreview.join(', ')}
            {extra > 0 && <span className="text-muted-foreground"> {format(th.recipientsMore, { count: extra })}</span>}
          </span>
        );
      },
    },
    {
      id: 'documents',
      header: th.table.documents,
      width: 'hidden @4xl/list:block w-[90px]',
      render: (envelope) => (
        <span className="text-sm tabular-nums text-muted-foreground">
          {plural(envelope.documentCount, th.documentCount)}
        </span>
      ),
    },
    {
      id: 'updated',
      header: th.table.updated,
      width: 'hidden @lg/list:block w-[120px]',
      render: (envelope) => (
        <time dateTime={envelope.updatedAt} className="text-sm tabular-nums text-muted-foreground">
          {dateFormat.date(envelope.updatedAt)}
        </time>
      ),
    },
  ];

  const empty = emptyCopy(folder, th);

  return (
    <>
      <PanelEntityList<SignEnvelopeSummary>
        items={requests}
        isLoading={query.isLoading}
        error={query.error}
        columns={columns}
        onRowClick={open}
        // Only drafts can be deleted; a sent request is voided from its own page.
        onDelete={canDelete ? (envelope) => (envelope.status === 'draft' ? setDeleting(envelope) : undefined) : undefined}
        searchQuery={search}
        onSearchChange={setSearch}
        searchFields={['title']}
        searchPlaceholder={th.searchPlaceholder}
        filters={filterConfigs}
        activeFilters={filters}
        onFiltersChange={setFilters}
        groups={groups}
        leftActionButtons={
          <GroupByMenu value={grouping} options={statusesOf(folder).length > 1 ? ['none', 'status', 'sender'] : ['none', 'sender']} onChange={setGrouping} />
        }
        actionButtons={<FromTemplateButton />}
        createButton={canCreate ? { label: th.newRequest, onClick: () => void newRequest() } : undefined}
        hasMore={query.hasNextPage}
        isLoadingMore={query.isFetchingNextPage}
        onLoadMore={() => void query.fetchNextPage()}
        emptyState={{
          icon: <SignatureIllustration />,
          title: empty.title,
          description: empty.description,
          action: canCreate && empty.canCreate ? { label: th.newRequest, onClick: () => void newRequest() } : undefined,
        }}
        noResultsState={{ title: th.noResultsTitle, description: th.noResultsDescription }}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(isOpen) => !isOpen && setDeleting(null)}
        title={th.delete.title}
        description={format(th.delete.description, { name: deleting?.title ?? '' })}
        confirmLabel={th.delete.confirm}
        variant="destructive"
        onConfirm={() => (deleting ? confirmDelete(deleting) : undefined)}
      />
    </>
  );
}
