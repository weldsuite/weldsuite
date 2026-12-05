import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Square } from 'lucide-react';
import { SlideshowPlayer, type ShowPos } from '@weldsuite/slides-renderer';
import { Button } from '@weldsuite/ui/components/button';
import { PageLoader } from '@weldsuite/ui/components/page-loader';
import { usePresentationSnapshot, useShow, useUpdateShow } from '@/hooks/queries/use-presentation-show-queries';
import { useI18n } from '@/lib/i18n/provider';
import { pollViewsForSlide } from '@/app/weldslides/present/poll-views';
import { rendererLabels } from '@/app/weldslides/present/present-helpers';
import { useDeckSource } from '@/app/weldslides/present/use-deck-source';
import { useShowLive } from '@/app/weldslides/present/use-show-live';
import type { MeetingShow } from './use-meeting-presentation';

interface Props {
  show: MeetingShow;
  isPresenter: boolean;
  /** Step back to the call; the deck keeps running. */
  onBack: () => void;
  /** The presenter ends the show. */
  onStop: () => void;
}

/**
 * The deck on the call's stage: a full-viewport layer over the call (the call
 * keeps running underneath, audio included). The presenter steers it; everyone
 * else follows the show's position from its socket.
 */
export function MeetingPresentationStage({ show, isPresenter, onBack, onStop }: Readonly<Props>) {
  const { t, format } = useI18n();
  const p = t.weldslidesPresent;
  const m = p.meeting;
  const resolveSrc = useDeckSource();
  const deck = usePresentationSnapshot(show.presentationId);
  const record = useShow(show.showId);
  const live = useShowLive(show.showId);
  const update = useUpdateShow();
  const [own, setOwn] = useState<ShowPos | null>(null);
  const labels = useMemo(() => rendererLabels(p, format), [p, format]);

  // The show's own position wins for a follower; the presenter's moves show at once.
  useEffect(() => {
    if (record.data?.position && !own) setOwn(record.data.position);
  }, [record.data, own]);
  const position: ShowPos | null = isPresenter ? (own ?? live.state.position ?? null) : (live.state.position ?? record.data?.position ?? null);

  const first = useMemo(() => {
    if (!deck.presentation) return null;
    const slides = deck.presentation.slides();
    const s = slides.find((x) => !x.hidden) ?? slides[0];
    return s ? { slideId: s.id, step: 0 } : null;
  }, [deck.presentation]);
  const shown = position ?? first;

  const pollViews = useMemo(
    () => (deck.presentation && shown && record.data ? pollViewsForSlide(deck.presentation, shown.slideId, record.data.polls, live.state.pollStates, live.state.results) : undefined),
    [deck.presentation, shown, record.data, live.state.pollStates, live.state.results],
  );

  const move = (to: ShowPos) => {
    setOwn(to);
    update.mutate({ showId: show.showId, input: { position: { slideId: to.slideId, step: to.step } } });
  };

  const ended = live.state.ended || record.data?.status === 'ended';

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-black text-white" role="region" aria-label={m.stageLabel}>
      <div className="flex items-center gap-3 bg-black/80 px-3 py-2 text-sm">
        <Button variant="secondary" size="sm" onClick={onBack}>
          <ArrowLeft className="size-4" />
          {m.backToCall}
        </Button>
        <span className="truncate" aria-live="polite">
          {ended ? m.ended : isPresenter ? p.meeting.presenting : show.presenterName ? format(m.presentedBy, { name: show.presenterName }) : m.following}
        </span>
        {isPresenter ? (
          <Button variant="destructive" size="sm" className="ml-auto" onClick={onStop}>
            <Square className="size-4 fill-current" />
            {m.stop}
          </Button>
        ) : null}
      </div>
      <div className="relative min-h-0 flex-1">
        {deck.isLoading || !deck.presentation || !shown ? (
          <PageLoader />
        ) : (
          <SlideshowPlayer
            presentation={deck.presentation}
            version={deck.revision}
            position={shown}
            interactive={isPresenter && !ended}
            onPositionChange={isPresenter ? move : undefined}
            resolveSrc={resolveSrc}
            pollResults={pollViews}
            pollLabels={labels.poll}
            mediaLabels={labels.media}
            slideLabel={(n) => format(p.common.slide, { number: n })}
            keyboard={isPresenter}
            className="absolute inset-0"
          />
        )}
      </div>
    </div>
  );
}
