/**
 * WeldSign home: signature requests by folder. "New request" creates a draft
 * straight away and opens it in the editor, so nothing typed is ever lost.
 */

import { useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { useCreateIntent } from '@/hooks/use-create-intent';
import {
  SIGN_ENVELOPE_FOLDERS,
  type SignEnvelopeFolder,
  type SignEnvelopeSummary,
} from '@weldsuite/app-api-client/schemas/weldsign';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { PanelEntityList, type ColumnDef } from '@/components/panel-entity-list';
import { useRouter } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { useCreateSignEnvelope, useDeleteSignEnvelope, useSignEnvelopes } from '@/hooks/queries/use-weldsign-queries';
import { usePreferredDateTime } from '@/lib/i18n/use-preferred-date-time';
import { SignatureIllustration } from './components/empty-illustrations';
import { EnvelopeStatusBadge } from './components/status-badge';
import { FromTemplateButton } from './templates/from-template';

type HomeStrings = ReturnType<typeof useI18n>['t']['weldsign']['home'];

/** What an empty list says: it depends on the folder, and on whether a search is running. */
function emptyCopy(folder: SignEnvelopeFolder, searching: boolean, th: HomeStrings) {
  if (searching) return { title: th.noResultsTitle, description: th.noResultsDescription, canCreate: false };
  if (folder === 'action_required') {
    return { title: th.actionRequiredEmptyTitle, description: th.actionRequiredEmptyDescription, canCreate: false };
  }
  if (folder === 'all') return { title: th.emptyTitle, description: th.emptyDescription, canCreate: true };
  return { title: th.noResultsTitle, description: th.noResultsDescription, canCreate: false };
}

export default function WeldSignHome() {
  const { t, format, plural } = useI18n();
  const th = t.weldsign.home;
  const router = useRouter();
  const [folder, setFolder] = useState<SignEnvelopeFolder>('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search.trim());
  const [deleting, setDeleting] = useState<SignEnvelopeSummary | null>(null);

  const query = useSignEnvelopes(folder, deferredSearch);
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

  const empty = emptyCopy(folder, deferredSearch !== '', th);

  return (
    <>
      <PanelEntityList<SignEnvelopeSummary>
        items={query.envelopes}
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
        leftActionButtons={
          // The first tab's text lines up with the columns below it: the tab's own padding sticks out.
          <div role="tablist" aria-label={th.title} className="-ml-2.5 flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none]">
            {SIGN_ENVELOPE_FOLDERS.map((value) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={folder === value}
                onClick={() => setFolder(value)}
                className={cn(
                  'shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-sm transition-colors',
                  folder === value ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {th.folders[value]}
              </button>
            ))}
          </div>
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
