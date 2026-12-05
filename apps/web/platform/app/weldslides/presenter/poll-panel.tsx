import { useEffect } from 'react';
import { PollResults, type PollResultsLabels } from '@weldsuite/slides-renderer';
import type { Presentation } from '@weldsuite/slides-engine';
import type { Show } from '@weldsuite/app-api-client/schemas/presentations';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { useShowResults, useUpdateShow } from '@/hooks/queries/use-presentation-show-queries';
import { useI18n } from '@/lib/i18n/provider';
import { pollResultsView, pollsOnSlide } from '../present/poll-views';
import type { ShowLiveAction, ShowLiveState } from '../present/use-show-live';

interface Props {
  presentation: Presentation;
  slideId: string;
  show: Show;
  live: ShowLiveState;
  dispatch: (action: ShowLiveAction) => void;
  labels: PollResultsLabels;
}

/** The polls on the current slide: open and close them, put the results on screen, watch the votes come in. */
export function PollPanel({ presentation, slideId, show, live, dispatch, labels }: Readonly<Props>) {
  const { t } = useI18n();
  const p = t.weldslidesPresent.presenter;
  const update = useUpdateShow();
  const results = useShowResults(show.id, { live: show.status === 'live' });

  // Catch up with what the records say; the socket keeps it current afterwards.
  useEffect(() => {
    dispatch({ type: 'show', show });
  }, [dispatch, show]);
  useEffect(() => {
    if (results.data) dispatch({ type: 'results', results: results.data.results });
  }, [dispatch, results.data]);

  const polls = pollsOnSlide(show.polls, slideId);
  if (polls.length === 0) return <p className="text-sm text-muted-foreground">{p.noPolls}</p>;

  const chartOf = (pollId: string) => {
    for (const el of presentation.paintOrder(slideId)) if (el.id === pollId && el.type === 'poll') return el.poll?.chart;
    return undefined;
  };
  const patch = (pollId: string, change: { open?: boolean; showResults?: boolean }) => update.mutate({ showId: show.id, input: { poll: { pollId, ...change } } });

  return (
    <div className="flex flex-col gap-4">
      <ErrorBanner error={update.isError ? p.pollFailed : null} onDismiss={() => update.reset()} />
      {polls.map((poll) => {
        const state = live.pollStates[poll.id] ?? { pollId: poll.id, open: false, showResults: false };
        return (
          <section key={poll.id} className="rounded-lg border bg-card p-3" aria-label={poll.question}>
            <div className="mb-2 flex items-start justify-between gap-2">
              <h3 className="text-sm font-medium">{poll.question}</h3>
              <Badge variant={state.open ? 'default' : 'secondary'}>{state.open ? p.pollOpen : p.pollClosed}</Badge>
            </div>
            <PollResults data={pollResultsView(poll, live.results[poll.id], chartOf(poll.id))} chart={chartOf(poll.id)} labels={labels} hideQuestion className="h-40 w-full" />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button size="sm" variant={state.open ? 'outline' : 'default'} disabled={update.isPending || show.status === 'ended'} onClick={() => patch(poll.id, { open: !state.open })}>
                {state.open ? p.closePoll : p.openPoll}
              </Button>
              <Button size="sm" variant="outline" aria-pressed={state.showResults} disabled={update.isPending || show.status === 'ended'} onClick={() => patch(poll.id, { showResults: !state.showResults })}>
                {state.showResults ? p.hideResults : p.showResults}
              </Button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
