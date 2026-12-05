import { useParams, useSearch } from '@tanstack/react-router';
import { Button } from '@weldsuite/ui/components/button';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { usePresentationSnapshot } from '@/hooks/queries/use-presentation-show-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Presenter } from './presenter';

/** `/weldslides/$presentationId/presenter`: the presenter's window, over the app chrome. */
export default function PresenterPage() {
  const { t } = useI18n();
  const p = t.weldslidesPresent.common;
  const { presentationId = '' } = useParams({ strict: false });
  const search = useSearch({ strict: false }) as { slide?: string; show?: string };
  const { presentation, revision, isLoading, isError, refetch } = usePresentationSnapshot(presentationId);

  if (isLoading) {
    return (
      <div className="fixed inset-0 z-50 bg-background" role="status" aria-label={p.loading}>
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
  return <Presenter key={presentationId} presentationId={presentationId} presentation={presentation} revision={revision} startSlide={search.slide} showId={search.show} />;
}
