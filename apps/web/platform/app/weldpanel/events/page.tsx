/**
 * Events: every event of the project, newest first, as the standard list. The
 * toolbar picks the period, the events and the filters; search finds one
 * person's events by their id. A row opens the event with all its properties.
 * "Live" keeps the newest events on screen and asks for new ones by itself.
 */

import { useMemo, useState } from 'react';
import { ListTree } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { PanelProjectDto } from '@weldsuite/app-api-client/schemas/weldpanel';
import type { PanelEventRow, PanelEventsSpec, PanelFilter } from '@weldsuite/app-api-client/schemas/weldpanel-query';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { Label } from '@weldsuite/ui/components/label';
import { Switch } from '@weldsuite/ui/components/switch';
import { CountryFlag } from '@/components/country-flag';
import { useObjectPanel, useObjectPanelUrlSync } from '@/components/object-panel';
import { PANEL_PERSON_TYPE, panelPersonId } from '@/components/objects/panel-person/panel-person-tabs';
import { PanelEntityList, type ColumnDef } from '@/components/panel-entity-list';
import { useWeldPanelEvents, useWeldPanelEventsTail } from '@/hooks/queries/use-weldpanel-queries';
import { useDebounce } from '@/hooks/use-debounce';
import { useI18n } from '@/lib/i18n/provider';
import { AnalyticsListPage } from '../components/analytics-page';
import { CsvExportButton } from '../components/chart-card';
import { DateRangePicker } from '../components/date-range-picker';
import { PanelDefinitionsProvider } from '../components/definitions';
import { FilterBuilder } from '../components/filter-builder';
import { QueryErrorState } from '../components/query-error-state';
import { VisitorAvatar } from '../components/visitor-avatar';
import { csvFilename } from '../lib/csv';
import { browserTimezone, todayYmd, useDateRange } from '../lib/date-range';
import { countryName, formatDateTimeSeconds } from '../lib/format';
import { visitorLabel } from '../lib/people';
import { useBotMark } from '../lib/use-bot-mark';
import { PanelEventsSkeleton } from '../skeletons';
import { EventFilter } from './event-filter';
import { EventSheet } from './event-sheet';

const DAY_MS = 86_400_000;
/** How many of the newest events the live tail keeps on screen. */
const TAIL_LIMIT = 100;

/** An event's row: `id` is the event id, so the list can key and click it. */
type EventListRow = PanelEventRow & { id: string };

export default function EventsPage() {
  const { t } = useI18n();
  // The API asks for both: a report over raw events that names people.
  const canReadPeople = useCan('panel_people:read');
  const canReadReports = useCan('panel_reports:read');
  const te = t.weldpanel.observe.events;
  return (
    <AnalyticsListPage title={te.title} skeleton={<PanelEventsSkeleton />}>
      {(project) =>
        canReadPeople && canReadReports ? (
          <PanelDefinitionsProvider key={project.id} projectId={project.id}>
            <EventsList project={project} />
          </PanelDefinitionsProvider>
        ) : (
          <EmptyState icon={ListTree} title={te.title} description={t.weldpanel.observe.common.noPermission} />
        )
      }
    </AnalyticsListPage>
  );
}

/** The columns of the CSV: the event's own fields, then its properties as one JSON cell. */
function csvRow(event: PanelEventRow): Record<string, string | null> {
  return {
    time: event.ts,
    event: event.name,
    distinct_id: event.distinctId,
    user_id: event.userId,
    session_id: event.sessionId,
    url: event.url,
    country: event.country,
    device: event.deviceType,
    browser: event.browser,
    os: event.os,
    properties: JSON.stringify(event.properties),
  };
}

function EventsList({ project }: Readonly<{ project: PanelProjectDto }>) {
  const { t, language } = useI18n();
  const te = t.weldpanel.observe.events;
  const tc = t.weldpanel.observe.common;
  const canWatch = useCan('panel_recordings:read');
  const { canMark, mark } = useBotMark(project.id);
  // The person opened from an event is kept in the URL (`?stack=`), as on Users.
  useObjectPanelUrlSync('/weldpanel/events');
  const { open: openPanel } = useObjectPanel();

  const [range, setRange] = useDateRange();
  const [events, setEvents] = useState<string[]>([]);
  const [filters, setFilters] = useState<PanelFilter[]>([]);
  const [search, setSearch] = useState('');
  const person = useDebounce(search.trim(), 300);
  const [live, setLive] = useState(false);
  const [selected, setSelected] = useState<PanelEventRow | null>(null);

  const scope = useMemo(
    () => ({ kind: 'events' as const, projectId: project.id, timezone: browserTimezone(), filters, events, distinctId: person || undefined }),
    [project.id, filters, events, person],
  );
  const spec = useMemo<PanelEventsSpec>(() => ({ ...scope, dateRange: range }), [scope, range]);
  // Only the last two days while live, so a tail left open keeps asking for little (yesterday too: at midnight today is empty).
  const today = todayYmd();
  const yesterday = todayYmd(new Date(Date.now() - DAY_MS));
  const tailSpec = useMemo<PanelEventsSpec>(() => ({ ...scope, dateRange: { from: yesterday, to: today }, limit: TAIL_LIMIT }), [scope, yesterday, today]);

  const paged = useWeldPanelEvents(spec, { enabled: !live });
  const tail = useWeldPanelEventsTail(tailSpec, { enabled: live });
  const { error, isLoading, refetch } = live ? tail : paged;
  const rows = live ? tail.data?.result.events : paged.data?.events;
  const items = useMemo<EventListRow[]>(() => (rows ?? []).map((event) => ({ ...event, id: event.eventId })), [rows]);
  const narrowed = events.length > 0 || filters.length > 0 || person !== '';

  const columns: ColumnDef<EventListRow>[] = [
    {
      id: 'event',
      header: te.columns.event,
      width: 'flex-1 min-w-[140px]',
      render: (event) => (
        <span className="block truncate font-medium" title={event.name}>
          {event.name}
        </span>
      ),
    },
    {
      id: 'person',
      header: te.columns.person,
      width: 'hidden shrink-0 @xl/list:block w-[200px]',
      render: (event) => {
        const name = visitorLabel(event, tc.anonymous);
        return (
          <div className="flex min-w-0 items-center gap-2.5">
            <VisitorAvatar name={name} />
            <span className="truncate">{name}</span>
          </div>
        );
      },
    },
    {
      id: 'page',
      header: te.columns.page,
      width: 'hidden shrink-0 @3xl/list:block w-[240px]',
      render: (event) => {
        const text = [event.path, event.detail].filter(Boolean).join(' · ') || '–';
        return (
          <span className="block truncate text-muted-foreground" title={text}>
            {text}
          </span>
        );
      },
    },
    {
      id: 'where',
      header: te.columns.where,
      width: 'hidden shrink-0 @5xl/list:block w-[150px]',
      render: (event) =>
        event.country ? (
          <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
            <CountryFlag code={event.country} />
            <span className="truncate">{countryName(event.country, language)}</span>
          </span>
        ) : (
          <span className="text-muted-foreground">–</span>
        ),
    },
    {
      id: 'time',
      header: te.columns.time,
      width: 'w-[180px] shrink-0',
      render: (event) => <span className="block truncate whitespace-nowrap tabular-nums text-muted-foreground">{formatDateTimeSeconds(event.ts, language)}</span>,
    },
  ];

  if (isLoading && !rows && !error) return <PanelEventsSkeleton />;

  const icon = <ListTree className="size-8 text-muted-foreground" />;
  const noMatch = { icon, title: te.noMatchTitle, description: te.noMatchDescription };
  return (
    <>
      {error && (
        <div className="px-4 pt-4">
          <QueryErrorState error={error} onRetry={() => void refetch()} />
        </div>
      )}
      {live && (
        <p className="border-b px-4 py-2 text-sm text-muted-foreground" role="status">
          {te.liveNote}
        </p>
      )}
      <PanelEntityList<EventListRow>
        items={items}
        isLoading={false}
        columns={columns}
        hideFilter
        searchQuery={search}
        onSearchChange={setSearch}
        searchPlaceholder={te.search}
        leftActionButtons={
          <>
            {!live && <DateRangePicker value={range} onChange={setRange} align="start" />}
            <EventFilter projectId={project.id} events={events} onChange={setEvents} />
            <FilterBuilder projectId={project.id} filters={filters} onChange={setFilters} />
          </>
        }
        actionButtons={
          <>
            <Label className="flex h-8 cursor-pointer items-center gap-2 text-sm font-normal">
              <Switch checked={live} onCheckedChange={setLive} />
              {te.live}
            </Label>
            {/* The events loaded so far (this page and any "load more"), not the whole period. */}
            <CsvExportButton disabled={items.length === 0} csv={() => ({ filename: csvFilename(`${project.name} ${te.title}`), rows: items.map(csvRow) })} />
          </>
        }
        onRowClick={(event) => setSelected(event)}
        hasMore={!live && paged.hasNextPage}
        isLoadingMore={paged.isFetchingNextPage}
        onLoadMore={() => void paged.fetchNextPage()}
        emptyState={narrowed ? noMatch : { icon, title: te.emptyTitle, description: te.emptyDescription }}
        noResultsState={noMatch}
      />
      <EventSheet
        event={selected}
        onClose={() => setSelected(null)}
        projectId={project.id}
        canOpenSession={canWatch}
        onOpenPerson={(event) => {
          setSelected(null);
          openPanel({ type: PANEL_PERSON_TYPE, id: panelPersonId(project.id, event.distinctId) });
        }}
        onOnlyEvent={(event) => {
          setSelected(null);
          setEvents([event.name]);
        }}
        onOnlyPerson={(event) => {
          setSelected(null);
          setSearch(event.distinctId);
        }}
        onMarkBot={
          canMark
            ? (event) => {
                setSelected(null);
                void mark(event.distinctId, 'bot');
              }
            : undefined
        }
      />
    </>
  );
}
