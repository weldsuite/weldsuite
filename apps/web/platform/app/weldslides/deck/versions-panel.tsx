import { useState } from 'react';
import { toast } from 'sonner';
import { MoreVertical } from 'lucide-react';
import type { PresentationVersion } from '@weldsuite/app-api-client/schemas/presentations';
import { Presentation, isWellFormedSnapshot } from '@weldsuite/slides-engine';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { usePresentationVersionMutations, usePresentationVersions } from '@/hooks/queries/use-presentation-queries';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import { PanelShell } from '../editor/panels/panel-ui';
import type { SlidesController } from '../editor/model/slides-controller';
import { useDeckDownload } from '../use-slide-files';

/**
 * Named versions of a deck: name the current one, rename one, download one as
 * .pptx, or restore one (the room keeps the current deck as an automatic
 * version first, so a restore can be undone by restoring that).
 */
export function VersionsPanel({
  controller,
  deckId,
  name,
  canEdit,
  people,
}: {
  controller: SlidesController;
  deckId: string;
  name: string;
  canEdit: boolean;
  people: { id: string; name: string }[];
}) {
  const { t, language, format } = useI18n();
  const tv = t.weldslides.versions;
  const { presentations } = useAppApi();
  const pages = usePresentationVersions(deckId);
  const { create, rename, restore } = usePresentationVersionMutations(deckId);
  const downloadDeck = useDeckDownload();
  const versions = pages.data?.pages.flatMap((page) => page.data);
  const [naming, setNaming] = useState<{ version: PresentationVersion | null; value: string } | null>(null);
  const [restoring, setRestoring] = useState<PresentationVersion | null>(null);

  const label = (v: PresentationVersion) => v.name ?? tv.automatic;
  const author = (v: PresentationVersion) => people.find((p) => p.id === v.createdById)?.name;
  const when = (v: PresentationVersion) => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(v.createdAt));

  const submit = () => {
    const value = naming?.value.trim();
    if (!naming || !value) return;
    const done = {
      onSuccess: () => {
        if (!naming.version) toast.success(tv.created);
        setNaming(null);
      },
      onError: () => toast.error(tv.failed),
    };
    if (naming.version) rename.mutate({ versionId: naming.version.id, name: value }, done);
    else create.mutate(value, done);
  };

  const download = async (version: PresentationVersion) => {
    try {
      const { data } = await presentations.versionSnapshot(deckId, version.id);
      if (!isWellFormedSnapshot(data.snapshot)) throw new Error('Not a deck snapshot');
      await downloadDeck(Presentation.fromSnapshot(data.snapshot), `${name} - ${label(version)}`);
    } catch {
      toast.error(tv.failed);
    }
  };

  return (
    <PanelShell title={tv.title} controller={controller} width="w-80">
      {canEdit && !naming && (
        <Button size="sm" variant="outline" onClick={() => setNaming({ version: null, value: '' })}>
          {tv.nameCurrent}
        </Button>
      )}
      {naming && (
        <form
          className="flex flex-col gap-2 rounded-lg border bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <input
            autoFocus
            value={naming.value}
            maxLength={255}
            aria-label={tv.namePlaceholder}
            placeholder={tv.namePlaceholder}
            onChange={(e) => setNaming({ ...naming, value: e.target.value })}
            onKeyDown={(e) => e.stopPropagation()}
            className="h-8 rounded border bg-background px-2"
          />
          <div className="flex justify-end gap-1">
            <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setNaming(null)}>
              {t.common.actions.cancel}
            </Button>
            <Button type="submit" size="sm" className="h-7" disabled={!naming.value.trim() || create.isPending || rename.isPending}>
              {t.common.actions.save}
            </Button>
          </div>
        </form>
      )}
      {pages.isError && <p className="text-destructive">{tv.loadFailed}</p>}
      {versions?.length === 0 && <p className="px-1 py-6 text-center text-muted-foreground">{tv.empty}</p>}
      <ul className="flex flex-col gap-2">
        {versions?.map((v) => (
          <li key={v.id} className="flex items-start gap-2 rounded-lg border bg-card p-3">
            <div className="min-w-0 flex-1">
              <div className={`truncate font-medium ${v.name ? '' : 'italic text-muted-foreground'}`} title={v.name ? undefined : tv.automaticHint}>
                {label(v)}
              </div>
              <div className="text-xs text-muted-foreground">
                {when(v)}
                {author(v) ? ` · ${format(tv.by, { name: author(v)! })}` : ''}
              </div>
            </div>
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <button type="button" aria-label={format(tv.actionsFor, { name: label(v) })} className="rounded p-1 hover:bg-accent">
                  <MoreVertical className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {canEdit && <DropdownMenuItem onSelect={() => setRestoring(v)}>{tv.restore}</DropdownMenuItem>}
                {canEdit && <DropdownMenuItem onSelect={() => setNaming({ version: v, value: v.name ?? '' })}>{tv.rename}</DropdownMenuItem>}
                <DropdownMenuItem onSelect={() => void download(v)}>{tv.download}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      {pages.hasNextPage && (
        <Button size="sm" variant="ghost" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
          {tv.showMore}
        </Button>
      )}
      <ConfirmDialog
        open={!!restoring}
        onOpenChange={(o) => !o && setRestoring(null)}
        title={restoring ? format(tv.restoreTitle, { name: label(restoring) }) : ''}
        description={tv.restoreDescription}
        confirmLabel={tv.restore}
        loading={restore.isPending}
        onConfirm={() => {
          if (!restoring) return;
          restore.mutate(restoring.id, {
            onSuccess: () => setRestoring(null),
            onError: () => toast.error(tv.failed),
          });
        }}
      />
    </PanelShell>
  );
}
