import { useMemo, useState } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { ChevronLeft, ChevronRight, Play } from 'lucide-react';
import { nextPosition, prevPosition, SlidePreview, SlideshowPlayer, useDeckModel, type ShowPos } from '@weldsuite/slides-renderer';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { cn } from '@weldsuite/ui/lib/utils';
import { usePresentationRecord, usePublishedDeck } from '@/hooks/queries/use-presentation-show-queries';
import { useAppApi } from '@/lib/api/use-app-api';
import { useI18n } from '@/lib/i18n/provider';
import { rendererLabels } from '../present/present-helpers';
import { useDeckSource } from '../present/use-deck-source';

/**
 * `/weldslides/view/$presentationId`: the published view of a deck, for
 * members of the workspace only (the route sits inside the signed-in app and
 * the backend checks access; public links are the audience portal's job).
 * It shows the publication's snapshot and its files, so members without
 * Drive access to the deck can view it; presenting the live deck needs that
 * access, so the Present button shows only when the deck itself is readable.
 */
export default function ViewPage() {
  const { t, format } = useI18n();
  const p = t.weldslidesPresent;
  const { presentationId = '' } = useParams({ strict: false });
  const { presentations } = useAppApi();
  const record = usePresentationRecord(presentationId);
  const { presentation, revision, title: publishedTitle, isLoading, isError, refetch } = usePublishedDeck(presentationId);
  const resolveSrc = useDeckSource((fileId) => presentations.publicationMediaPath(presentationId, fileId));
  const labels = useMemo(() => rendererLabels(p, format), [p, format]);
  const [at, setAt] = useState<ShowPos | null>(null);

  if (isLoading) return <PageLoader />;
  if (isError || !presentation) {
    return (
      <div className="p-6">
        <ErrorBanner error={p.view.workspaceOnly} />
        <Button variant="outline" className="mt-3" onClick={() => void refetch()}>
          {p.common.retry}
        </Button>
      </div>
    );
  }
  const title = (record.data as { title?: string } | undefined)?.title || publishedTitle || p.common.untitled;
  return (
    <Viewer
      key={presentationId}
      presentationId={presentationId}
      title={title}
      canPresent={record.isSuccess}
      presentation={presentation}
      revision={revision}
      position={at}
      onPosition={setAt}
      resolveSrc={resolveSrc}
      labels={labels}
    />
  );
}

function Viewer({
  presentationId,
  title,
  canPresent,
  presentation,
  revision,
  position,
  onPosition,
  resolveSrc,
  labels,
}: Readonly<{
  presentationId: string;
  title: string;
  canPresent: boolean;
  presentation: NonNullable<ReturnType<typeof usePublishedDeck>['presentation']>;
  revision: number;
  position: ShowPos | null;
  onPosition: (p: ShowPos) => void;
  resolveSrc: (src: string) => string | null;
  labels: ReturnType<typeof rendererLabels>;
}>) {
  const { t, format } = useI18n();
  const p = t.weldslidesPresent;
  const model = useDeckModel(presentation, revision);
  const current: ShowPos | null = position ?? (model.slides[0] ? { slideId: model.slides[0].id, step: 0 } : null);
  if (!current) return <p className="p-6 text-muted-foreground">{p.common.empty}</p>;
  const prev = prevPosition(model.slides, current);
  const next = nextPosition(model.slides, current);
  const number = model.slides.findIndex((s) => s.id === current.slideId) + 1;

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="truncate text-lg font-semibold">{title}</h1>
        <span className="text-sm text-muted-foreground" aria-live="polite">
          {format(p.common.slideOfTotal, { number, total: model.slides.length })}
        </span>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" size="icon" disabled={!prev} onClick={() => prev && onPosition(prev)} aria-label={p.view.previous}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="outline" size="icon" disabled={!next} onClick={() => next && onPosition(next)} aria-label={p.view.next}>
            <ChevronRight className="size-4" />
          </Button>
          {canPresent && (
            <Button asChild size="sm">
              <Link to="/weldslides/$presentationId/present" params={{ presentationId }}>
                <Play className="size-4" />
                {p.view.present}
              </Link>
            </Button>
          )}
        </div>
      </div>
      <div className="grid min-h-0 flex-1 gap-3 md:grid-cols-[10rem_minmax(0,1fr)]">
        <ol className="flex gap-2 overflow-auto md:flex-col" aria-label={p.view.slideList}>
          {model.slides.map((s, i) => (
            <li key={s.id} className="shrink-0 [contain-intrinsic-size:auto_90px] [content-visibility:auto]">
              <button
                type="button"
                onClick={() => onPosition({ slideId: s.id, step: 0 })}
                aria-label={format(p.common.slide, { number: i + 1 })}
                aria-current={s.id === current.slideId ? 'true' : undefined}
                className={cn('block w-36 overflow-hidden rounded-md border-2 md:w-full', s.id === current.slideId ? 'border-primary' : 'border-transparent')}
              >
                <SlidePreview model={model} slideId={s.id} step={s.steps} resolveSrc={resolveSrc} />
              </button>
            </li>
          ))}
        </ol>
        <div className="relative min-h-0 overflow-hidden rounded-lg bg-black">
          <SlideshowPlayer
            presentation={presentation}
            version={revision}
            position={current}
            onPositionChange={(to) => onPosition(to)}
            resolveSrc={resolveSrc}
            pollLabels={labels.poll}
            mediaLabels={labels.media}
            slideLabel={(n) => format(p.common.slide, { number: n })}
            keyboard={false}
            className="absolute inset-0"
          />
        </div>
      </div>
    </div>
  );
}
