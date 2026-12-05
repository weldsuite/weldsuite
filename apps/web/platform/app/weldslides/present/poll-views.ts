import type { Presentation } from '@weldsuite/slides-engine';
import type { PollResultsView } from '@weldsuite/slides-renderer';
import type { PollResult, ShowPoll, ShowPollState } from '@weldsuite/app-api-client/schemas/presentations';

const EMPTY_RESULT = (pollId: string, slideId: string): PollResult => ({ pollId, slideId, responses: 0, counts: {} });

/** One poll's results as the chart component draws them. */
export function pollResultsView(poll: ShowPoll, result: PollResult | undefined, chart: PollResultsView['chart']): PollResultsView {
  const r = result ?? EMPTY_RESULT(poll.id, poll.slideId);
  return {
    question: poll.question,
    kind: poll.kind,
    options: poll.options,
    counts: r.counts,
    responses: r.responses,
    average: r.average,
    scale: poll.scale,
    chart,
  };
}

/**
 * The polls on `slideId` whose results are on screen, by poll element id:
 * those the presenter has chosen to show (the audience sees the same). With
 * `all` every poll of the slide gets a view (the presenter's own panel).
 */
export function pollViewsForSlide(
  presentation: Presentation,
  slideId: string,
  polls: readonly ShowPoll[],
  states: Readonly<Record<string, ShowPollState>>,
  results: Readonly<Record<string, PollResult>>,
  all = false,
): Record<string, PollResultsView> {
  const out: Record<string, PollResultsView> = {};
  for (const el of presentation.paintOrder(slideId)) {
    if (el.type !== 'poll' || !el.poll) continue;
    const poll = polls.find((p) => p.id === el.id);
    if (!poll) continue;
    if (!all && !states[poll.id]?.showResults) continue;
    out[el.id] = pollResultsView(poll, results[poll.id], el.poll.chart);
  }
  return out;
}

/** Polls of a slide, in stacking order. */
export function pollsOnSlide(polls: readonly ShowPoll[], slideId: string): ShowPoll[] {
  return polls.filter((p) => p.slideId === slideId);
}
