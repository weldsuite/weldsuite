/**
 * Results tab of a form, one page: the headline numbers, every chart (how the
 * form is doing, one per question, where people leave) and the responses under
 * them. The period and the version narrow all of it and are in the address.
 * The data refreshes when the realtime sync map invalidates the form's queries
 * and when the window gets focus again.
 */

import { useEffect, useMemo, useRef } from 'react';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Share, ShieldOff } from 'lucide-react';
import type { FormDetail, FormInsights, FormResultsSummary } from '@weldsuite/app-api-client/schemas/weldforms';
import { AnalyticsRangePicker } from '@weldsuite/ui/components/analytics-range-picker';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FigureRow, type FigureRowItem } from '@weldsuite/ui/components/figure-row';
import { FilterSelect } from '@weldsuite/ui/components/filter-select';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { WeldformsResultsBodySkeleton, WeldformsResultsSkeleton } from '@/app/weldforms/skeletons';
import { TabEmptyState } from '@/components/objects/_shared/tab-empty-state';
import { useFormVersions } from '@/hooks/queries/use-weldforms-queries';
import { useAiSummary, useFormInsights, useFormSummary } from '@/hooks/queries/use-weldforms-results-queries';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import { cn } from '@/lib/utils';
import { FormsIllustration } from '../components/forms-illustration';
import { TabActions } from '../form/tab-actions';
import { formatDuration } from './duration';
import { FormGate, FormTabFrame } from './form-gate';
import { ALL_TIME, RESULT_PERIODS, insightsQuery, periodQuery } from './period';
import { ResponsesList } from './responses-list';
import { resultCharts } from './result-charts';
import { ArrangeActions, ResultsCharts } from './results-charts';
import { parseResultsSearch, type ResultsSearch } from './search';
import { percentOf } from './summary-cards';
import { useResultsLayout } from './use-results-layout';

/** Pixels kept free above the responses when a link lands on them. */
const ROOM_ABOVE = 24;

export default function ResultsTabPage() {
  const { formId = '' } = useParams({ strict: false });
  return <FormGate formId={formId} fallback={<WeldformsResultsSkeleton />}>{(form) => <ResultsContent key={form.id} form={form} />}</FormGate>;
}

function ResultsContent({ form }: Readonly<{ form: FormDetail }>) {
  const { t } = useI18n();
  const tr = t.weldformsResults.results;
  if (form.permissions.readResponses) return <Results form={form} />;
  return (
    <FormTabFrame>
      <EmptyState icon={ShieldOff} title={tr.noAccessTitle} description={tr.noAccessDescription} />
    </FormTabFrame>
  );
}

/** The period, the version and where to land, from the address. */
function useResultsSearch() {
  const search = parseResultsSearch(useSearch({ strict: false }));
  const navigate = useNavigate();
  const update = (patch: ResultsSearch) =>
    void navigate({ to: '.', search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }), replace: true });
  return {
    period: search.range ?? ALL_TIME,
    versionId: search.version,
    openResponses: search.tab === 'responses',
    setPeriod: (period: string) => update({ range: period === ALL_TIME ? undefined : period }),
    setVersion: (version: string | undefined) => update({ version }),
  };
}

function Results({ form }: Readonly<{ form: FormDetail }>) {
  const { t, format } = useI18n();
  const tr = t.weldformsResults.results;
  const { period, versionId, openResponses, setPeriod, setVersion } = useResultsSearch();
  const versions = useFormVersions(form.id).data ?? [];

  const range = useMemo(() => periodQuery(period), [period]);
  const scope = useMemo(() => ({ ...range, ...(versionId ? { versionId } : {}) }), [range, versionId]);
  const summary = useFormSummary(form.id, scope);
  const insights = useFormInsights(form.id, insightsQuery(range, form.createdAt));
  const ai = !useAiSummary(form.id, null, (summary.data?.totalResponses ?? 0) > 0).unavailable;
  const charts = useMemo(() => resultCharts(summary.data, insights.data, ai), [summary.data, insights.data, ai]);
  const layout = useResultsLayout(form.id, charts);

  const loading = summary.isLoading || insights.isLoading;
  const updating = summary.isPlaceholderData || insights.isPlaceholderData;
  const failed = summary.isError || insights.isError;
  const { data: numbers } = summary;
  const { data: activity } = insights;

  // A link to someone's response lands on the list, once what is above it has its height.
  const pageRef = useRef<HTMLDivElement>(null);
  const responsesRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const [page, responses] = [pageRef.current, responsesRef.current];
    if (openResponses && !loading && page && responses) page.scrollTop = responses.offsetTop - ROOM_ABOVE;
  }, [openResponses, loading]);

  const untouched = numbers?.totalResponses === 0 && activity?.views === 0 && activity.starts === 0;
  if (untouched && !failed && Object.keys(scope).length === 0) return <NothingYet form={form} />;

  const presets = [ALL_TIME, ...RESULT_PERIODS].map((value) => ({ value, label: t.analytics.ranges[value] }));

  return (
    // `relative`: the text for screen readers is placed in this page and not in the shell around it.
    <div ref={pageRef} className="relative h-full overflow-y-auto">
      <TabActions>
        {layout.editing ? (
          <ArrangeActions layout={layout} />
        ) : (
          <>
            {versions.length > 1 && (
              <FilterSelect
                value={versionId}
                onChange={setVersion}
                options={versions.map((version) => ({ value: version.id, label: format(tr.versionLabel, { number: version.number }) }))}
                allLabel={tr.allVersions}
                ariaLabel={tr.versionFilter}
                className="hidden min-w-0 lg:flex"
              />
            )}
            <AnalyticsRangePicker size="sm" value={period} onValueChange={setPeriod} presets={presets} />
            {layout.canEdit && (
              <Button type="button" variant="outline" size="sm" className="hidden md:inline-flex" onClick={layout.start}>
                {t.projects.analyticsReports.editLayout}
              </Button>
            )}
          </>
        )}
      </TabActions>

      <PageColumn className="space-y-8 py-6">
        {failed && (
          <ErrorState
            message={t.weldformsResults.common.loadFailed}
            onRetry={() => {
              void summary.refetch();
              void insights.refetch();
            }}
          />
        )}
        {loading ? (
          <WeldformsResultsBodySkeleton />
        ) : (
          <div className={cn('space-y-8 transition-opacity', updating && 'opacity-60')} aria-busy={updating}>
            <Figures summary={numbers} insights={activity} splitByVersion={!versionId} />
            <ResultsCharts
              formId={form.id}
              charts={charts}
              insights={activity}
              layout={layout}
              ai={ai}
              note={versionId ? tr.insights.everyVersion : undefined}
            />
          </div>
        )}
        <section ref={responsesRef} aria-labelledby="form-responses">
          <h2 id="form-responses" className="text-base leading-5 font-semibold">
            {tr.responses.title}
          </h2>
          <ResponsesList form={form} scope={scope} />
        </section>
      </PageColumn>
    </div>
  );
}

/** The headline numbers over the charts. */
function Figures({
  summary,
  insights,
  splitByVersion,
}: Readonly<{ summary: FormResultsSummary | undefined; insights: FormInsights | undefined; splitByVersion: boolean }>) {
  const { t, format, language } = useI18n();
  const { insights: ti, summary: ts, allVersions } = t.weldformsResults.results;
  const dash = t.weldformsResults.common.noValue;
  const number = new Intl.NumberFormat(language, { maximumFractionDigits: 1 });
  // Views and starts are not kept per version: say so when the rest of the page is.
  const note = splitByVersion ? undefined : allVersions;

  const items: FigureRowItem[] = [];
  if (insights) items.push({ key: 'views', label: ti.views, value: number.format(insights.views), note }, { key: 'starts', label: ti.starts, value: number.format(insights.starts), note });
  if (summary) items.push({ key: 'responses', label: ts.totalResponses, value: number.format(summary.totalResponses) });
  if (insights) {
    items.push(
      { key: 'rate', label: ti.completionRate, value: insights.completionRate === null ? dash : `${percentOf(insights.completionRate, 1)}%`, note },
      { key: 'time', label: ti.averageTime, value: formatDuration(insights.averageDurationMs, ti.durationFormat, format) ?? dash, note },
    );
  }
  if (summary && summary.averageScore !== null) items.push({ key: 'score', label: ts.averageScore, value: number.format(summary.averageScore) });
  return <FigureRow columns="auto" className="max-sm:grid max-sm:grid-cols-2" items={items} />;
}

/** Nobody has seen the form: the way to people is sharing it. */
function NothingYet({ form }: Readonly<{ form: FormDetail }>) {
  const { t } = useI18n();
  const router = useRouter();
  const ts = t.weldformsResults.results.summary;
  return (
    <div className="flex h-full items-center justify-center overflow-y-auto">
      <TabEmptyState
        illustration={<FormsIllustration />}
        title={ts.emptyTitle}
        description={ts.emptyDescription}
        action={{ label: ts.share, icon: <Share className="size-4" />, onClick: () => router.push(`/weldforms/${form.id}/share`) }}
      />
    </div>
  );
}
