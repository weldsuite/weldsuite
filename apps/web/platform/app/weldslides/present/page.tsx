import { useParams, useSearch } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { usePresentationSnapshot } from '@/hooks/queries/use-presentation-show-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Slideshow } from './slideshow';

/** `/weldslides/$presentationId/present`: the full-screen slideshow, over the app chrome. */
export default function PresentPage() {
  const { t } = useI18n();
  const p = t.weldslidesPresent.common;
  const { presentationId = '' } = useParams({ strict: false });
  const search = useSearch({ strict: false }) as { slide?: string; show?: string; fs?: string };
  const { presentation, revision, isLoading, isError, refetch } = usePresentationSnapshot(presentationId);

  if (isLoading) {
    return (
      <div className="fixed inset-0 z-50 bg-black" role="status" aria-label={p.loading}>
        <PageLoader />
      </div>
    );
  }
  if (isError || !presentation) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-background p-6 text-center">
        <p className="text-muted-foreground">{isError ? p.notFound : p.loadFailed}</p>
        <Button variant="outline" onClick={() => void refetch()}>
          {p.retry}
        </Button>
      </div>
    );
  }
  return (
    <Slideshow
      key={presentationId}
      presentationId={presentationId}
      presentation={presentation}
      revision={revision}
      startSlide={search.slide}
      showId={search.show}
      fullscreenOnClick={search.fs === '1'}
    />
  );
}
