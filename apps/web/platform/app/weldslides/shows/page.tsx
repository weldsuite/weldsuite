import { useMemo, useState } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { ArrowLeft, Download } from 'lucide-react';
import { EN_LOCALE, NL_LOCALE, writeCsv, writeXlsx } from '@weldsuite/sheets-engine';
import { PollResults } from '@weldsuite/slides-renderer';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { usePresentationSnapshot, useShowResults } from '@/hooks/queries/use-presentation-show-queries';
import { useI18n } from '@/lib/i18n/provider';
import { baseLanguage } from '@/lib/i18n/locales';
import { fileNameFor, saveFile } from '@/app/weldsheets/files';
import { pollResultsView } from '../present/poll-views';
import { rendererLabels } from '../present/present-helpers';
import { buildResultsWorkbook, RESPONSES_SHEET, answerText, type ExportTexts } from './results-export';
import { WeldSlidesShowResultsSkeleton } from '../skeletons';

/** `/weldslides/$presentationId/shows/$showId`: what a show's polls came to, and the download. */
export default function ShowResultsPage() {
  const { t, format, language } = useI18n();
  const p = t.weldslidesPresent;
  const s = p.shows;
  const { presentationId = '', showId = '' } = useParams({ strict: false });
  const [downloadFailed, setDownloadFailed] = useState(false);
  const snapshot = usePresentationSnapshot(presentationId);
  const results = useShowResults(showId, { live: false });
  const data = results.data;
  const live = data?.show.status === 'live';
  const labels = useMemo(() => rendererLabels(p, format), [p, format]);
  const date = useMemo(() => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }), [language]);

  const slideNumber = useMemo(() => {
    const ids = snapshot.presentation?.slides().map((x) => x.id) ?? [];
    return (slideId: string) => {
      const at = ids.indexOf(slideId);
      return at >= 0 ? at + 1 : null;
    };
  }, [snapshot.presentation]);

  const exportTexts: ExportTexts = useMemo(
    () => ({
      sheetSummary: s.sheetSummary,
      sheetResponses: s.sheetResponses,
      colSlide: s.colSlide,
      colQuestion: s.colQuestion,
      colKind: s.colKind,
      colResponses: s.colResponses,
      colAverage: s.colAverage,
      colOption: s.colOption,
      colCount: s.colCount,
      colName: s.colName,
      colAnswer: s.colAnswer,
      colTime: s.colTime,
      anonymous: s.anonymous,
      kinds: { single: s.kindSingle, multiple: s.kindMultiple, rating: s.kindRating, ranking: s.kindRanking },
    }),
    [s],
  );

  const download = async (kind: 'xlsx' | 'csv') => {
    if (!data) return;
    setDownloadFailed(false);
    try {
      const locale = baseLanguage(language) === 'nl' ? NL_LOCALE : EN_LOCALE;
      const engine = buildResultsWorkbook(data, exportTexts, slideNumber);
      const name = fileNameFor(`${s.title} ${date.format(new Date(data.show.startedAt))}`);
      if (kind === 'xlsx') {
        const bytes = await writeXlsx(engine, { locale });
        saveFile(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${name}.xlsx`);
      } else {
        // The byte-order mark makes Excel read it as UTF-8.
        saveFile(new Blob([`\uFEFF${writeCsv(engine, RESPONSES_SHEET, { locale })}`], { type: 'text/csv;charset=utf-8' }), `${name}.csv`);
      }
    } catch {
      setDownloadFailed(true);
    }
  };

  if (results.isLoading) return <WeldSlidesShowResultsSkeleton />;
  if (results.isError || !data) {
    return (
      <div className="p-6">
        <ErrorBanner error={s.loadFailed} />
        <Button variant="outline" className="mt-3" onClick={() => void results.refetch()}>
          {p.common.retry}
        </Button>
      </div>
    );
  }

  const { show } = data;
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6 p-6">
      <div>
        <Button asChild variant="ghost" size="sm" className="-ml-2">
          <Link to="/weldslides/$presentationId" params={{ presentationId }}>
            <ArrowLeft className="size-4" />
            {s.back}
          </Link>
        </Button>
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <h1 className="text-xl font-semibold">{s.title}</h1>
          <Badge variant={live ? 'default' : 'secondary'}>{live ? s.statusLive : s.statusEnded}</Badge>
          <div className="ml-auto flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void download('xlsx')}>
              <Download className="size-4" />
              {s.downloadXlsx}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void download('csv')}>
              <Download className="size-4" />
              {s.downloadCsv}
            </Button>
          </div>
        </div>
      </div>

      <ErrorBanner error={downloadFailed ? s.downloadFailed : null} onDismiss={() => setDownloadFailed(false)} />

      <dl className="grid grid-cols-2 gap-4 rounded-lg border bg-card p-4 text-sm sm:grid-cols-4">
        <Fact label={s.colKind} value={show.kind === 'meeting' ? s.kindMeeting : s.kindAudience} />
        <Fact label={s.started} value={date.format(new Date(show.startedAt))} />
        <Fact label={s.endedAt} value={show.endedAt ? date.format(new Date(show.endedAt)) : '-'} />
        <Fact label={s.peakAudience} value={String(show.peakAudience)} />
      </dl>

      <section aria-labelledby="show-polls" className="flex flex-col gap-4">
        <h2 id="show-polls" className="text-lg font-medium">
          {s.polls}
        </h2>
        {show.polls.length === 0 ? (
          <EmptyState title={s.noPolls} />
        ) : (
          show.polls.map((poll) => {
            const result = data.results.find((r) => r.pollId === poll.id);
            const chart = poll.kind === 'single' || poll.kind === 'multiple' ? 'bar' : 'column';
            const number = slideNumber(poll.slideId);
            return (
              <article key={poll.id} className="rounded-lg border bg-card p-4" aria-label={poll.question}>
                {number ? <p className="text-xs text-muted-foreground">{format(s.onSlide, { number })}</p> : null}
                <h3 className="mb-2 font-medium">{poll.question}</h3>
                <PollResults data={pollResultsView(poll, result, chart)} chart={chart} labels={labels.poll} hideQuestion className="h-56 w-full" />
              </article>
            );
          })
        )}
      </section>

      <section aria-labelledby="show-responses" className="flex flex-col gap-3">
        <h2 id="show-responses" className="text-lg font-medium">
          {s.responses}
        </h2>
        {data.responses.length === 0 ? (
          <EmptyState title={s.noResponses} />
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-left text-sm">
              <thead className="bg-muted text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-3 py-2">{s.colQuestion}</th>
                  <th scope="col" className="px-3 py-2">{s.colName}</th>
                  <th scope="col" className="px-3 py-2">{s.colAnswer}</th>
                  <th scope="col" className="px-3 py-2">{s.colTime}</th>
                </tr>
              </thead>
              <tbody>
                {data.responses.map((r, i) => {
                  const poll = show.polls.find((x) => x.id === r.pollId);
                  return (
                    <tr key={`${r.pollId}-${i}`} className="border-t">
                      <td className="px-3 py-2">{poll?.question ?? ''}</td>
                      <td className="px-3 py-2">{r.displayName ?? s.anonymous}</td>
                      <td className="px-3 py-2">{answerText(poll, r.answer)}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{date.format(new Date(r.updatedAt))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Fact({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}
