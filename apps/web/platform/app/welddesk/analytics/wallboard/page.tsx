/**
 * WeldDesk → Reports → Wallboard: the live queue for a screen on the wall
 * (TASK-1230). Laid out like the WeldBooks and WeldPanel dashboards: the
 * controls in a toolbar, no title row (the breadcrumb names the page), then
 * the figures bare on the page and the lists under them. Refetches every 15
 * seconds and when a conversation or the phone queue changes; a failed
 * refresh keeps the last numbers on screen and says so.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { Maximize2, Minimize2 } from 'lucide-react';
import { useRealtimeEvent } from '@weldsuite/realtime/react';
import { Link, useSearchParams } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { Button } from '@weldsuite/ui/components/button';
import { ChartSection } from '@weldsuite/ui/components/chart-section';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { FigureRow } from '@weldsuite/ui/components/figure-row';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ListToolbar } from '@weldsuite/ui/components/list-toolbar';
import { PageColumn } from '@weldsuite/ui/components/page-layout';
import { RankedBars, RankedBarsColumnHeadings, type RankedBarsColumns } from '@weldsuite/ui/components/ranked-bars';
import { usePresence } from '@/contexts/presence-context';
import { StatusDot } from '@weldsuite/ui/components/status-dot';
import { ToolbarSelect } from '@weldsuite/ui/components/toolbar-select';
import { MemberAvatar } from '@/components/member-avatar';
import { WallboardBodySkeleton } from '@/app/welddesk/skeletons';
import { cn } from '@/lib/utils';
import { useDeskWallboard } from '@/hooks/queries/use-desk-reports-queries';
import type { DeskWallboard } from '@weldsuite/core-api-client/schemas/helpdesk-live-reports';
import { formatClock, liveSeconds, countdownTo } from '../lib/wallboard-format';
import { formatDuration } from '../lib/report-labels';
import { useThrottledCallback } from './use-throttled-callback';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';

type WallboardT = ReturnType<typeof useI18n>['t']['helpdesk']['wallboard'];
type ReportsT = ReturnType<typeof useI18n>['t']['helpdesk']['reports'];

const ALL_TEAMS = '__all__';
/** Realtime events refetch at most this often. */
const REALTIME_REFETCH_MS = 2_000;
/** The lists under the figures: two columns once the page itself is wide enough, whatever stands beside it. */
const LIST_GRID = 'grid gap-x-12 gap-y-14 @3xl:grid-cols-2';

/** The current time, ticking once a second so waits and countdowns run live. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function formatCount(value: number): string {
  return value.toLocaleString(getIntlLocale(getLocale()));
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString(getIntlLocale(getLocale()), { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/**
 * When the numbers are from, on the toolbar: a green dot that pulses while
 * the board is live, an amber one once a refresh has failed.
 */
function LiveStatus({ generatedAt, stale, t }: Readonly<{ generatedAt: string; stale: boolean; t: WallboardT }>) {
  return (
    <span className="hidden h-8 items-center gap-2 rounded-md border px-3 text-sm text-muted-foreground sm:flex">
      <span
        aria-hidden
        className={cn('size-2 rounded-full', stale ? 'bg-amber-500' : 'bg-emerald-500 motion-safe:animate-pulse')}
      />
      <span className="tabular-nums">{t.updatedAt.replace('{time}', formatTime(generatedAt))}</span>
    </span>
  );
}

/** The queue in big figures, then the SLA and today's numbers in a row under them. */
function Figures({ data, now, t, tr }: Readonly<{ data: DeskWallboard; now: number; t: WallboardT; tr: ReportsT }>) {
  const { queue, sla, today } = data;
  const longestWait = liveSeconds(queue.oldestWaitingSeconds, data.generatedAt, now);
  return (
    <div className="space-y-10">
      <FigureRow
        size="large"
        items={[
          { key: 'open', label: t.tiles.open, value: formatCount(queue.open) },
          { key: 'unassigned', label: t.tiles.unassigned, value: formatCount(queue.unassigned) },
          { key: 'waiting', label: t.tiles.waiting, value: formatCount(queue.waiting) },
          { key: 'longestWait', label: t.tiles.longestWait, value: formatClock(longestWait, tr) },
        ]}
      />
      <FigureRow
        columns={5}
        items={[
          {
            key: 'breached',
            label: t.tiles.slaBreached,
            value: formatCount(sla.breached),
            tone: sla.breached > 0 ? 'destructive' : undefined,
          },
          {
            key: 'atRisk',
            label: t.tiles.slaAtRisk,
            value: formatCount(sla.atRisk),
            tone: sla.atRisk > 0 ? 'warning' : undefined,
          },
          { key: 'created', label: t.tiles.newToday, value: formatCount(today.created) },
          { key: 'resolved', label: t.tiles.resolvedToday, value: formatCount(today.resolved) },
          { key: 'firstResponse', label: t.tiles.firstResponseMedian, value: formatDuration(today.firstResponseMedianSeconds, tr) },
        ]}
      />
    </div>
  );
}

type DueTone = 'danger' | 'warning' | 'neutral';

/** The tone of a due SLA: red once breached or overdue, amber when at risk. */
function dueTone(status: DeskWallboard['sla']['dueSoon'][number]['status'], overdue: boolean): DueTone {
  if (status === 'breached' || overdue) return 'danger';
  return status === 'warning' ? 'warning' : 'neutral';
}

const DUE_DOT: Record<DueTone, string> = {
  danger: 'bg-destructive',
  warning: 'bg-amber-500',
  neutral: 'bg-muted-foreground/40',
};

const DUE_TEXT: Record<DueTone, string> = {
  danger: 'text-destructive',
  warning: 'text-amber-600 dark:text-amber-400',
  neutral: 'text-muted-foreground',
};

function DueNext({ data, now, t, tr }: Readonly<{ data: DeskWallboard; now: number; t: WallboardT; tr: ReportsT }>) {
  const rows = data.sla.dueSoon;
  return (
    <ChartSection title={t.dueNext.title}>
      {rows.length === 0 ? (
        <EmptyText>{t.dueNext.empty}</EmptyText>
      ) : (
        <ul className="-mx-2 grid">
          {rows.map((row) => {
            const { overdue, seconds } = countdownTo(row.dueAt, now);
            const tone = dueTone(row.status, overdue);
            const metric = row.metric ? (tr.labels.slaMetric as Record<string, string>)[row.metric] ?? row.metric : null;
            return (
              <li key={row.conversationId}>
                <Link
                  href={`/welddesk/inbox/${row.conversationId}`}
                  className="flex items-center gap-3 rounded-md px-2 py-2.5 outline-none transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span aria-hidden className={cn('size-2 shrink-0 rounded-full', DUE_DOT[tone])} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      <span className="font-normal tabular-nums text-muted-foreground">
                        {t.dueNext.conversation.replace('{number}', String(row.conversationNumber))}
                      </span>{' '}
                      {row.name}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {[metric, row.assigneeName ?? t.dueNext.unassigned].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <span className={cn('shrink-0 text-sm font-medium tabular-nums', DUE_TEXT[tone])}>
                    {(overdue ? t.dueNext.overdueBy : t.dueNext.dueIn).replace('{time}', formatClock(seconds, tr))}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </ChartSection>
  );
}

function PhoneBlock({
  phone,
  generatedAt,
  now,
  t,
  tr,
}: Readonly<{ phone: NonNullable<DeskWallboard['phone']>; generatedAt: string; now: number; t: WallboardT; tr: ReportsT }>) {
  const longestWait = liveSeconds(phone.longestWaitSeconds, generatedAt, now);
  return (
    <ChartSection title={t.phone.title}>
      <FigureRow
        columns={3}
        items={[
          { key: 'waiting', label: t.phone.waiting, value: formatCount(phone.waiting), tone: phone.waiting > 0 ? 'warning' : undefined },
          { key: 'longestWait', label: t.phone.longestWait, value: formatClock(longestWait, tr) },
          { key: 'agents', label: t.phone.availableAgents, value: formatCount(phone.availableAgents) },
          { key: 'answered', label: t.phone.answeredToday, value: formatCount(phone.answeredToday) },
          { key: 'missed', label: t.phone.missedToday, value: formatCount(phone.missedToday) },
          { key: 'abandoned', label: t.phone.abandonedToday, value: formatCount(phone.abandonedToday) },
        ]}
      />
    </ChartSection>
  );
}

const TEAM_NUMBER = 'w-20 px-2 text-right tabular-nums';

function TeamLoad({ teams, t }: Readonly<{ teams: DeskWallboard['teams']; t: WallboardT }>) {
  return (
    <ChartSection title={t.teams.title}>
      {teams.length === 0 ? (
        <EmptyText>{t.teams.empty}</EmptyText>
      ) : (
        // Scrolls sideways on a narrow screen; focusable so the keyboard can scroll it too.
        <section
          aria-label={t.teams.title}
          // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
          tabIndex={0}
          className="-mx-2 overflow-x-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <table className="w-full min-w-[26rem] text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="px-2 pb-2 text-left font-normal">
                  {t.teams.name}
                </th>
                <th scope="col" className={cn(TEAM_NUMBER, 'pb-2 font-normal')}>
                  {t.teams.open}
                </th>
                <th scope="col" className={cn(TEAM_NUMBER, 'pb-2 font-normal')}>
                  {t.teams.unassigned}
                </th>
                <th scope="col" className={cn(TEAM_NUMBER, 'pb-2 font-normal')}>
                  {t.teams.waiting}
                </th>
                <th scope="col" className={cn(TEAM_NUMBER, 'pb-2 font-normal')}>
                  {t.teams.breached}
                </th>
              </tr>
            </thead>
            <tbody>
              {teams.map((team) => (
                <tr key={team.id} className="border-t border-border/70">
                  <th scope="row" className="truncate px-2 py-2.5 text-left font-medium">
                    {team.name}
                  </th>
                  <td className={cn(TEAM_NUMBER, 'py-2.5')}>{formatCount(team.open)}</td>
                  <td className={cn(TEAM_NUMBER, 'py-2.5')}>{formatCount(team.unassigned)}</td>
                  <td className={cn(TEAM_NUMBER, 'py-2.5')}>{formatCount(team.waiting)}</td>
                  <td
                    className={cn(
                      TEAM_NUMBER,
                      'py-2.5',
                      team.breached > 0 ? 'font-medium text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {formatCount(team.breached)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </ChartSection>
  );
}

/**
 * An agent's avatar with their status dot, the same as everywhere else in the
 * app. Amber too when they are here but take no conversations.
 */
function AgentAvatar({ agent }: Readonly<{ agent: DeskWallboard['agents'][number] }>) {
  const { presenceMap } = usePresence();
  const presence = presenceMap[agent.id]?.status ?? 'offline';
  return (
    <span className="relative flex">
      <MemberAvatar userId={agent.id} name={agent.name} className="size-5" fallbackClassName="text-[9px]" aria-hidden />
      <StatusDot
        status={agent.away && presence === 'online' ? 'away' : presence}
        size="sm"
        showTooltip
        className="absolute -right-0.5 -bottom-0.5 box-content"
      />
    </span>
  );
}

function AgentLoad({ agents, t }: Readonly<{ agents: DeskWallboard['agents']; t: WallboardT }>) {
  const columns: RankedBarsColumns = { value: t.teams.open };
  return (
    <ChartSection
      title={t.agents.title}
      actions={agents.length > 0 ? <RankedBarsColumnHeadings columns={columns} /> : undefined}
    >
      <RankedBars
        label={t.agents.title}
        columns={columns}
        hideHeadings
        emptyText={t.agents.empty}
        items={agents.map((agent) => ({
          key: agent.id,
          label: agent.name,
          value: agent.open,
          display: formatCount(agent.open),
          icon: <AgentAvatar agent={agent} />,
        }))}
      />
    </ChartSection>
  );
}

export default function DeskWallboardPage() {
  const { t } = useI18n();
  const tw = t.helpdesk.wallboard;
  const tr = t.helpdesk.reports;
  const searchParams = useSearchParams();
  const navigate = useNavigate();
  const teamId = searchParams.get('team') || null;

  const rootRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const { data, isLoading, isError, refetch } = useDeskWallboard(teamId);
  const now = useNow();

  useBreadcrumbs([
    { label: t.helpdesk.title, href: '/welddesk' },
    { label: tr.title, href: '/welddesk/reports' },
    { label: tw.title },
  ]);

  // Realtime: conversations and the phone queue change the board; collapse a
  // burst of events into one refetch every couple of seconds.
  const refetchNow = useThrottledCallback(() => void refetch(), REALTIME_REFETCH_MS);
  useRealtimeEvent('desk_conversation', 'updated', refetchNow);
  useRealtimeEvent('desk_conversation', 'created', refetchNow);
  useRealtimeEvent('desk_message', 'created', refetchNow);
  useRealtimeEvent('desk_phone_queue', 'updated', refetchNow);

  // Teams seen so far: a filtered response only lists the chosen team, and the
  // picker must still offer the others.
  const [knownTeams, setKnownTeams] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (!data) return;
    setKnownTeams((current) => {
      const byId = new Map(current.map((team) => [team.id, team]));
      for (const team of data.teams) byId.set(team.id, { id: team.id, name: team.name });
      return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
    });
  }, [data]);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement !== null && document.fullscreenElement === rootRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    } else {
      void rootRef.current?.requestFullscreen().catch(() => undefined);
    }
  }, []);

  const selectTeam = useCallback(
    (value: string | null) => {
      void navigate({
        to: '/welddesk/reports/wallboard',
        search: value ? { team: value } : {},
        replace: true,
      });
    },
    [navigate],
  );

  let body: ReactNode;
  if (!data && isLoading) {
    body = <WallboardBodySkeleton />;
  } else if (!data) {
    body = (
      <div className="space-y-3">
        <ErrorState message={tw.loadError} onRetry={() => void refetch()} />
        {teamId && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={() => selectTeam(null)}>
              {tw.showAllTeams}
            </Button>
          </div>
        )}
      </div>
    );
  } else {
    body = (
      <>
        {isError && (
          <InfoBanner variant="warning" data-testid="wallboard-stale">
            {tw.stale.replace('{time}', formatTime(data.generatedAt))}
          </InfoBanner>
        )}
        <Figures data={data} now={now} t={tw} tr={tr} />
        {/* The tall SLA list on the left, the phone queue and the agents stacked beside it, the teams across the page. */}
        <div className="@container">
          <div className={LIST_GRID}>
            <DueNext data={data} now={now} t={tw} tr={tr} />
            <div className="min-w-0 space-y-14">
              {data.phone && <PhoneBlock phone={data.phone} generatedAt={data.generatedAt} now={now} t={tw} tr={tr} />}
              <AgentLoad agents={data.agents} t={tw} />
            </div>
          </div>
        </div>
        <TeamLoad teams={data.teams} t={tw} />
      </>
    );
  }

  const FullscreenIcon = fullscreen ? Minimize2 : Maximize2;
  const teamOptions =
    teamId && !knownTeams.some((team) => team.id === teamId) ? [...knownTeams, { id: teamId, name: teamId }] : knownTeams;

  return (
    <div ref={rootRef} className="flex h-full flex-col bg-background text-foreground">
      <ListToolbar
        leading={
          <ToolbarSelect
            label={tw.teamFilter}
            value={teamId ?? ALL_TEAMS}
            options={[{ value: ALL_TEAMS, label: tw.allTeams }, ...teamOptions.map((team) => ({ value: team.id, label: team.name }))]}
            onValueChange={(value) => selectTeam(value === ALL_TEAMS ? null : value)}
          />
        }
        actionButtons={
          <div className="flex items-center gap-2">
            {data && <LiveStatus generatedAt={data.generatedAt} stale={isError} t={tw} />}
            <Button variant="outline" size="sm" onClick={toggleFullscreen}>
              <FullscreenIcon aria-hidden />
              {fullscreen ? tw.exitFullscreen : tw.fullscreen}
            </Button>
          </div>
        }
      />
      <div className="flex-1 overflow-y-auto">
        {/* No title row, as on the WeldBooks dashboard: the breadcrumb names the page. */}
        <h1 className="sr-only">{tw.title}</h1>
        <PageColumn belowToolbar className={cn('space-y-14 pb-6', fullscreen && 'max-w-none md:[--page-side:2rem]')}>
          {body}
        </PageColumn>
      </div>
    </div>
  );
}
