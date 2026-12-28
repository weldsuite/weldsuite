/**
 * A release's page: how far it is, its items with their merged pull requests,
 * and its notes. A planned release is released from here, a released one can
 * be reopened. Reached from Tasks › Releases or the task panel.
 */

import { useEffect, useState } from 'react';
import { EllipsisVertical, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { isApiError } from '@weldsuite/api-client';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { KpiCard, KpiGrid } from '@weldsuite/ui/components/kpi-card';
import { DetailHeader } from '@weldsuite/ui/components/page-layout';
import type { ProjectReleaseDetail } from '@weldsuite/app-api-client/schemas/flow-agile';
import { useProjectPermissions } from '@/app/weldflow/contexts/project-permission-context';
import { dayToDate, isOverdue, releasePercent, sortReleases, unfinishedItems } from '@/app/weldflow/lib/releases';
import { FlowProjectReleaseSkeleton } from '@/app/weldflow/project/[projectId]/skeletons';
import { useObjectPanel } from '@/components/object-panel';
import { useProjectDelivery, useProjectRelease, useProjectReleases, useReopenRelease } from '@/hooks/queries/use-flow-agile-queries';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';
import { useParams, useRouter } from '@/lib/router';
import { apiMessage } from '../../../close/_lib/api-error';
import { useItemStatusLabel } from '../../../epics/[epicId]/_components/epic-items';
import { DeleteReleaseDialog } from '../_components/delete-release-dialog';
import { ReleaseFormDialog } from '../_components/release-form-dialog';
import { ReleaseStatusBadge, releasesHref } from '../_components/release-parts';
import { PutOutDialog } from './_components/put-out-dialog';
import { ReleaseItems } from './_components/release-items';
import { ReleaseNotes } from './_components/release-notes';

/** Release (or Reopen), and the menu to edit and delete. */
function ReleaseActions({ projectId, release }: Readonly<{ projectId: string; release: ProjectReleaseDetail }>) {
  const { t, format } = useI18n();
  const copy = t.flowReleases;
  const router = useRouter();
  const reopen = useReopenRelease(projectId);
  const releases = useProjectReleases(projectId);
  const [open, setOpen] = useState<'out' | 'edit' | 'delete' | null>(null);
  const planned = sortReleases(releases.data ?? []).filter((other) => other.status === 'planned' && other.id !== release.id);

  const reopenIt = () =>
    reopen.mutate(release.id, {
      onSuccess: () => toast.success(format(copy.actions.reopened, { name: release.name })),
      onError: (error) => toast.error(apiMessage(error, copy.actions.reopenFailed)),
    });

  return (
    <>
      {release.status === 'planned' ? (
        <Button type="button" size="sm" onClick={() => setOpen('out')}>
          {copy.actions.release}
        </Button>
      ) : (
        <Button type="button" size="sm" variant="outline" disabled={reopen.isPending} onClick={reopenIt}>
          <RotateCcw aria-hidden className="h-4 w-4" />
          {copy.actions.reopen}
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" aria-label={format(copy.list.actions, { name: release.name })} className="w-8 p-0">
            <EllipsisVertical aria-hidden className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setOpen('edit')}>
            <Pencil className="h-4 w-4" />
            {copy.actions.edit}
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setOpen('delete')}>
            <Trash2 className="h-4 w-4" />
            {copy.actions.delete}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <PutOutDialog open={open === 'out'} onOpenChange={(next) => setOpen(next ? 'out' : null)} projectId={projectId} release={release} planned={planned} />
      <ReleaseFormDialog open={open === 'edit'} onOpenChange={(next) => setOpen(next ? 'edit' : null)} projectId={projectId} release={release} />
      <DeleteReleaseDialog
        projectId={projectId}
        release={open === 'delete' ? release : null}
        onClose={() => setOpen(null)}
        onDeleted={() => router.replace(releasesHref(projectId))}
      />
    </>
  );
}

function ReleaseFigures({ release }: Readonly<{ release: ProjectReleaseDetail }>) {
  const { t, plural, format } = useI18n();
  const copy = t.flowReleases;
  const { formatMedium } = useDateLocale();
  const { progress } = release;
  const percent = releasePercent(progress);
  const target = dayToDate(release.targetDate);
  const out = release.status === 'released';
  return (
    <KpiGrid className="lg:grid-cols-3">
      <KpiCard
        label={copy.page.progress}
        value={`${percent}%`}
        hint={progress.points > 0 ? format(copy.page.points, { done: progress.pointsDone, total: progress.points }) : undefined}
        tone={percent === 100 ? 'success' : 'default'}
      />
      <KpiCard
        label={copy.page.items}
        value={format(copy.itemsDone, { done: progress.done, total: progress.items })}
        hint={plural(unfinishedItems(release.items).length, copy.page.open)}
      />
      <KpiCard
        label={out ? copy.page.releasedOn : copy.page.target}
        value={(out ? formatMedium(release.releasedAt) : formatMedium(target)) || copy.noDate}
        hint={out && target ? `${copy.page.target}: ${formatMedium(target)}` : undefined}
        tone={isOverdue(release, new Date()) ? 'danger' : 'default'}
      />
    </KpiGrid>
  );
}

export default function ReleasePage() {
  const params = useParams();
  const projectId = params.projectId as string;
  const releaseId = params.releaseId as string;
  const router = useRouter();
  const { t } = useI18n();
  const copy = t.flowReleases.page;
  const { canWrite } = useProjectPermissions();
  const { open: openPanel } = useObjectPanel();
  const statusLabel = useItemStatusLabel();

  const delivery = useProjectDelivery(projectId);
  const available = delivery.available && delivery.usesItemTypes;
  useEffect(() => {
    if (!delivery.isLoading && !available) router.replace(`/weldflow/project/${projectId}/tasks`);
  }, [delivery.isLoading, available, projectId, router]);

  const query = useProjectRelease(projectId, available ? releaseId : '');
  const release = query.data;
  const back = () => router.push(releasesHref(projectId));

  if (delivery.isLoading || !available || query.isLoading) return <FlowProjectReleaseSkeleton />;

  const missing = query.isError && isApiError(query.error) && query.error.status === 404;
  if (missing || (release && release.projectId !== projectId)) {
    return (
      <div className="p-6">
        <EmptyState
          title={copy.notFound}
          action={
            <Button type="button" variant="outline" onClick={back}>
              {copy.back}
            </Button>
          }
        />
      </div>
    );
  }
  if (!release) {
    return (
      <div className="p-6">
        <ErrorState message={copy.loadFailed} onRetry={() => void query.refetch()} retryLabel={t.flowAgile.shared.retry} />
      </div>
    );
  }

  const { naming, featureLevel } = delivery.settings.itemTypes;
  return (
    <div className="space-y-6 p-3 md:p-4">
      <DetailHeader
        onBack={back}
        backLabel={copy.back}
        title={release.name}
        badges={<ReleaseStatusBadge release={release} />}
        actions={canWrite ? <ReleaseActions projectId={projectId} release={release} /> : undefined}
      />
      <ReleaseFigures release={release} />
      <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <section aria-labelledby="release-items-heading" className="min-w-0 space-y-3">
          <h2 id="release-items-heading" className="text-sm font-semibold">
            {copy.itemsTitle}
          </h2>
          {release.items.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">{copy.emptyItems}</p>
          ) : (
            <ReleaseItems
              items={release.items}
              naming={naming}
              featureLevel={featureLevel}
              statusLabel={statusLabel}
              onOpen={(id) => openPanel({ type: 'task', id })}
            />
          )}
        </section>
        <aside className="min-w-0 space-y-6">
          <ReleaseNotes projectId={projectId} release={release} canWrite={canWrite} />
          {release.description ? (
            <section aria-labelledby="release-description-heading" className="space-y-2 rounded-lg border border-border p-4">
              <h2 id="release-description-heading" className="text-sm font-semibold">
                {copy.description}
              </h2>
              <p className="whitespace-pre-line text-sm">{release.description}</p>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
