import { useMemo, useState } from 'react';
import { useUiPreferenceMutation } from '@/hooks/queries/use-ui-preference';
import { useUserPreferences } from '@/hooks/queries/use-settings-queries';
import {
  hideChart,
  layoutToStore,
  parseResultsLayout,
  placeResults,
  sameResults,
  showChart,
  type ResultChart,
  type ResultsLayout,
} from './result-charts';
import type { ChartBox } from '@/app/weldflow/analytics/lib/chart-layout';

/**
 * The member's own arrangement of a form's charts, and the copy being edited.
 * It is kept with their preferences, so it is the same on every device and
 * changes nothing for others who read the form's results.
 */
export function useResultsLayout(formId: string, charts: readonly ResultChart[]) {
  const { data: preferences } = useUserPreferences();
  const { mutateAsync, isPending: saving } = useUiPreferenceMutation('weldformsResultsLayouts');
  const stored = preferences?.uiPreferences?.weldformsResultsLayouts;
  const saved = useMemo(() => parseResultsLayout(stored?.[formId]), [stored, formId]);
  // The layout being edited; null outside edit mode.
  const [draft, setDraft] = useState<ResultsLayout | null>(null);
  const { hidden } = draft ?? saved;
  const boxes = useMemo(() => placeResults(charts, draft ?? saved), [charts, draft, saved]);
  const editing = draft !== null;

  return {
    boxes,
    editing,
    saving,
    /** Not before the preferences are there: saving writes the other forms' layouts along. */
    canEdit: preferences !== undefined && charts.length > 0,
    changed: editing && !sameResults({ boxes, hidden }, { boxes: placeResults(charts, saved), hidden: saved.hidden }),
    /** The charts that can be put back. */
    hiddenCharts: charts.filter(({ id }) => hidden.includes(id)),
    start: () => setDraft({ charts: boxes, hidden }),
    cancel: () => setDraft(null),
    arrange: (next: ChartBox[]) => setDraft({ charts: next, hidden }),
    hide: (id: string) => setDraft(hideChart(boxes, hidden, id)),
    show: (chart: ResultChart) => setDraft(showChart(boxes, hidden, chart)),
    save: async () => {
      await mutateAsync({ ...stored, [formId]: layoutToStore(boxes, hidden, saved, charts) });
      setDraft(null);
    },
  };
}

export type ResultsLayoutState = ReturnType<typeof useResultsLayout>;
