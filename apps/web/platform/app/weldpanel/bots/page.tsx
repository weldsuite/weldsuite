/**
 * Bots: the visits the bot filter kept out of every other report, the last
 * seen first, each with why it was taken for a bot's. The toolbar picks the
 * period and one reason; a row's menu says "not a bot", and "Marked by hand"
 * lists the visitors someone marked.
 */

import { useMemo, useState } from 'react';
import { Bot, UserCheck, UserRoundCog } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { PanelProjectDto } from '@weldsuite/app-api-client/schemas/weldpanel';
import type { PanelBotReason, PanelBotVisit, PanelBotsSpec } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { Button } from '@weldsuite/ui/components/button';
import { DropdownMenuItem } from '@weldsuite/ui/components/dropdown-menu';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { CountryFlag } from '@/components/country-flag';
import { PanelEntityList, type ColumnDef } from '@/components/panel-entity-list';
import { useWeldPanelBots } from '@/hooks/queries/use-weldpanel-queries';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';
import { AnalyticsListPage } from '../components/analytics-page';
import { DateRangePicker } from '../components/date-range-picker';
import { QueryErrorState } from '../components/query-error-state';
import { browserTimezone, useDateRange } from '../lib/date-range';
import { countryName, formatDateTime, formatNumber } from '../lib/format';
import { visitorLabel } from '../lib/people';
import { useBotMark } from '../lib/use-bot-mark';
import { PanelBotsSkeleton } from '../skeletons';
import { MarksSheet } from './marks-sheet';

/** The reason picker's value for no reason in particular. */
const ALL = 'all';

export default function BotsPage() {
  const { t } = useI18n();
  // The API asks for both: a report that names visitors.
  const canReadPeople = useCan('panel_people:read');
  const canReadReports = useCan('panel_reports:read');
  const tb = t.weldpanel.observe.bots;
  return (
    <AnalyticsListPage title={tb.title} skeleton={<PanelBotsSkeleton />}>
      {(project) =>
        canReadPeople && canReadReports ? (
          <BotsList key={project.id} project={project} />
        ) : (
          <EmptyState icon={Bot} title={tb.title} description={t.weldpanel.observe.common.noPermission} />
        )
      }
    </AnalyticsListPage>
  );
}

/** A crawler goes by its name, a visitor marked by hand by their id. */
function useVisitName() {
  const { t } = useI18n();
  return (visit: PanelBotVisit): string => {
    if (visit.botName) return visit.botName;
    if (visit.reason !== 'manual') return visit.userId ?? t.weldpanel.observe.bots.unnamed;
    return visitorLabel({ userId: visit.userId, distinctId: visit.visitorId }, t.weldpanel.observe.common.anonymous);
  };
}

/** What the page is, or that this project's filter is off. */
function FilterNote({ project }: Readonly<{ project: PanelProjectDto }>) {
  const { t } = useI18n();
  const tb = t.weldpanel.observe.bots;
  if (project.settings.botFilter) return <p className="border-b px-4 py-2 text-sm text-muted-foreground">{tb.note}</p>;
  return (
    <p className="flex flex-wrap items-center gap-x-2 border-b px-4 py-2 text-sm" role="status">
      {tb.offNote}
      <Link href={`/weldpanel/projects/${project.id}`} className="font-medium underline underline-offset-4">
        {tb.offAction}
      </Link>
    </p>
  );
}

function BotsList({ project }: Readonly<{ project: PanelProjectDto }>) {
  const { t, language } = useI18n();
  const tb = t.weldpanel.observe.bots;
  const nameOf = useVisitName();
  const { canMark, mark, isPending } = useBotMark(project.id);

  const [range, setRange] = useDateRange();
  const [reason, setReason] = useState<PanelBotReason | null>(null);
  const [showMarks, setShowMarks] = useState(false);
  const spec = useMemo<PanelBotsSpec>(
    () => ({ kind: 'bots', projectId: project.id, dateRange: range, timezone: browserTimezone(), reason: reason ?? undefined }),
    [project.id, range, reason],
  );
  const { data, error, isLoading, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useWeldPanelBots(spec);
  const visits = data?.visits ?? [];
  const reasons = data?.reasons ?? [];
  // A reason picked earlier stays in the list when the new period has none of it.
  const options = reason && !reasons.some((row) => row.reason === reason) ? [...reasons, { reason, visits: 0, events: 0 }] : reasons;

  const columns: ColumnDef<PanelBotVisit>[] = [
    {
      id: 'visitor',
      header: tb.columns.visitor,
      width: 'flex-1 min-w-[140px]',
      render: (visit) => (
        <span className="block truncate font-medium" title={visit.visitorId}>
          {nameOf(visit)}
        </span>
      ),
    },
    {
      id: 'reason',
      header: tb.columns.reason,
      width: 'hidden shrink-0 @xl/list:block w-[230px]',
      render: (visit) => <span className="block truncate">{tb.reasons[visit.reason]}</span>,
    },
    {
      id: 'page',
      header: tb.columns.page,
      width: 'hidden shrink-0 @3xl/list:block w-[200px]',
      render: (visit) => {
        const page = `${visit.host ?? ''}${visit.entryPath ?? ''}` || '–';
        return (
          <span className="block truncate text-muted-foreground" title={page}>
            {page}
          </span>
        );
      },
    },
    {
      id: 'where',
      header: tb.columns.where,
      width: 'hidden shrink-0 @5xl/list:block w-[150px]',
      render: (visit) =>
        visit.country ? (
          <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
            <CountryFlag code={visit.country} />
            <span className="truncate">{countryName(visit.country, language)}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">–</span>
        ),
    },
    {
      id: 'events',
      header: tb.columns.events,
      width: 'hidden shrink-0 @2xl/list:block w-[80px]',
      render: (visit) => <span className="block tabular-nums">{formatNumber(visit.events, language)}</span>,
    },
    {
      id: 'lastSeen',
      header: tb.columns.lastSeen,
      width: 'w-[160px] shrink-0',
      render: (visit) => <span className="block truncate whitespace-nowrap tabular-nums text-muted-foreground">{formatDateTime(visit.lastSeenAt, language)}</span>,
    },
  ];

  if (isLoading && !data && !error) return <PanelBotsSkeleton />;

  const icon = <Bot className="size-8 text-muted-foreground" />;
  return (
    <>
      {error && (
        <div className="px-4 pt-4">
          <QueryErrorState error={error} onRetry={() => void refetch()} />
        </div>
      )}
      <FilterNote project={project} />
      <PanelEntityList<PanelBotVisit>
        items={visits}
        isLoading={false}
        columns={columns}
        hideFilter
        leftActionButtons={
          <>
            <DateRangePicker value={range} onChange={setRange} align="start" />
            <Select value={reason ?? ALL} onValueChange={(next) => setReason(next === ALL ? null : (next as PanelBotReason))}>
              <SelectTrigger size="sm" aria-label={tb.chooseReason} className="w-auto max-w-72 shadow-none">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>{tb.allReasons}</SelectItem>
                {options.map((row) => (
                  <SelectItem key={row.reason} value={row.reason}>
                    {tb.reasons[row.reason]} ({formatNumber(row.visits, language)})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
        actionButtons={
          canMark && (
            <Button type="button" variant="outline" size="sm" onClick={() => setShowMarks(true)}>
              <UserRoundCog />
              {tb.marks.title}
            </Button>
          )
        }
        rowMenu={
          canMark
            ? (visit) => (
                <DropdownMenuItem disabled={isPending} onClick={() => void mark(visit.visitorId, 'not_bot', { lasting: visit.lasting })}>
                  <UserCheck />
                  {tb.notABot}
                </DropdownMenuItem>
              )
            : undefined
        }
        hasMore={hasNextPage}
        isLoadingMore={isFetchingNextPage}
        onLoadMore={() => void fetchNextPage()}
        emptyState={
          reason ? { icon, title: tb.noMatchTitle, description: tb.noMatchDescription } : { icon, title: tb.emptyTitle, description: tb.emptyDescription }
        }
      />
      <MarksSheet projectId={project.id} open={showMarks} onOpenChange={setShowMarks} />
    </>
  );
}
