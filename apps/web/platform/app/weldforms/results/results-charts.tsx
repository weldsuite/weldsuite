import { useState } from 'react';
import { toast } from 'sonner';
import { Plus } from 'lucide-react';
import type { FormInsights } from '@weldsuite/app-api-client/schemas/weldforms';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@weldsuite/ui/components/dropdown-menu';
import { ChartArrangeMenu } from '@/app/weldflow/analytics/_components/chart-arrange-menu';
import { ReportChartGrid } from '@/app/weldflow/analytics/_components/report-chart-grid';
import { useI18n } from '@/lib/i18n/provider';
import { ActivityCard, DropOffCard, SourcesCard } from './activity-cards';
import { FormAiSummaryCard } from './ai-summary';
import { QuestionCard } from './question-card';
import type { ResultChart } from './result-charts';
import type { ResultsLayoutState } from './use-results-layout';

/** What a chart is called: the question, or what it is about. */
function useChartTitle() {
  const { t } = useI18n();
  const tr = t.weldformsResults.results;
  return (chart: ResultChart): string => {
    switch (chart.kind) {
      case 'activity':
        return tr.insights.activityTitle;
      case 'ai':
        return tr.ai.titleForm;
      case 'dropOff':
        return tr.insights.dropOffTitle;
      case 'sources':
        return tr.insights.sourceTitle;
      case 'question':
        return chart.card.title;
    }
  };
}

interface ResultsChartsProps {
  formId: string;
  charts: ResultChart[];
  insights: FormInsights | undefined;
  layout: ResultsLayoutState;
  /** Whether summaries can be made on this install. */
  ai: boolean;
  /** Said under the charts that are not split by version. */
  note?: string;
}

/** All of a form's charts in the grid the analytics reports use, with the same way to arrange them. */
export function ResultsCharts({ formId, charts, insights, layout, ai, note }: Readonly<ResultsChartsProps>) {
  const { t } = useI18n();
  const titleOf = useChartTitle();
  const { boxes, editing } = layout;
  // They animate when the page opens. From the first edit on they are drawn at once: they would replay it at every size.
  const [animated, setAnimated] = useState(true);
  if (editing && animated) setAnimated(false);
  // Read out after a change from a chart's menu; `count` makes a repeated change read out again.
  const [announcement, setAnnouncement] = useState({ text: '', count: 0 });

  const renderChart = (id: string) => {
    const chart = charts.find((candidate) => candidate.id === id);
    if (!chart) return null;
    const title = titleOf(chart);
    const announce = (action: string) => setAnnouncement(({ count }) => ({ text: `${title}: ${action}`, count: count + 1 }));
    const removeLabel = t.weldformsResults.results.layout.remove;
    const frame = {
      editing,
      menu: editing && (
        <ChartArrangeMenu
          chart={{ id, title }}
          boxes={boxes}
          onArrange={(next, action) => {
            layout.arrange(next);
            announce(action);
          }}
          deleteLabel={removeLabel}
          onDelete={() => {
            layout.hide(id);
            announce(removeLabel);
          }}
        />
      ),
    };
    if (chart.kind === 'question') {
      return <QuestionCard card={chart.card} title={title} formId={formId} ai={ai} animated={animated} frame={frame} />;
    }
    if (chart.kind === 'ai') return <FormAiSummaryCard formId={formId} title={title} frame={frame} />;
    if (!insights) return null;
    const shared = { insights, title, note, frame };
    if (chart.kind === 'activity') return <ActivityCard {...shared} animated={animated} />;
    return chart.kind === 'dropOff' ? <DropOffCard {...shared} /> : <SourcesCard {...shared} />;
  };

  return (
    <>
      <ReportChartGrid boxes={boxes} editing={editing} onChange={layout.arrange} renderChart={renderChart} />
      <output className="sr-only">
        <span key={announcement.count}>{announcement.text}</span>
      </output>
    </>
  );
}

/** The tabs row while the charts are arranged: put a chart back, cancel, save. */
export function ArrangeActions({ layout }: Readonly<{ layout: ResultsLayoutState }>) {
  const { t } = useI18n();
  const tr = t.projects.analyticsReports;
  const titleOf = useChartTitle();
  const save = async () => {
    try {
      await layout.save();
    } catch {
      toast.error(t.weldformsResults.results.layout.saveFailed);
    }
  };
  return (
    <>
      {layout.hiddenCharts.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm">
              <Plus />
              {tr.addChart}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 max-w-72 overflow-y-auto">
            {layout.hiddenCharts.map((chart) => (
              <DropdownMenuItem key={chart.id} onSelect={() => layout.show(chart)}>
                <span className="truncate">{titleOf(chart)}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <Button type="button" variant="outline" size="sm" disabled={layout.saving} onClick={layout.cancel}>
        {tr.cancel}
      </Button>
      <Button type="button" size="sm" disabled={!layout.changed || layout.saving} onClick={() => void save()}>
        {layout.saving ? tr.savingLayout : tr.saveLayout}
      </Button>
    </>
  );
}
