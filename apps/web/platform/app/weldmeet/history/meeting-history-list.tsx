/**
 * `MeetingHistoryList` — the single source of truth for the meeting-history
 * list UI.
 *
 * This holds the entire EntityList setup (columns, filters, date grouping,
 * sort, the per-meeting row, recordings, the actions menu, and the rename
 * dialog) shared by BOTH:
 *   - the full-page WeldMeet history view (`/weldmeet/history`)
 *   - the Meetings tab inside the CRM object panels (`meetings-tab.tsx`)
 *
 * Keeping it here means the two surfaces never drift: change a column, a
 * badge, the row, or a menu item once and both update. The only thing each
 * surface supplies is the `filter` — the page lists completed/failed/
 * cancelled meetings workspace-wide; the tab scopes them to the current
 * entity via `counterpartyId` / `personId`.
 */

import { useRowNavigate } from '@/hooks/use-row-navigate';
import { useAuth } from '@/lib/auth';
import { useState, useMemo, useCallback } from 'react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import {
  Phone,
  EllipsisVertical,
  ExternalLink,
  Copy,
  Download,
  Trash2,
  Link,
  Pencil,
  CalendarPlus,
  FileText,
  Sparkles,
} from 'lucide-react';
import { VideoCameraIcon } from '../components/video-camera-icon';
import { isToday, isYesterday } from 'date-fns';
import { cn } from '@/lib/utils';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { toast } from 'sonner';
import { TabEmptyIllustration } from '@/components/objects/_shared/tab-empty-state';
import {
  EntityList,
  type HeaderColumn,
  type FilterConfig,
  type GroupConfig,
  type ActiveFilter,
  type SortState,
} from '@/components/entity-list';
import { getTranslations } from '@/lib/i18n';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { usePermissions } from '@weldsuite/permissions/react';
import {
  useMeetings,
  useDeleteMeeting,
  useUpdateMeeting,
  useRecordingsList,
  type Meeting,
  type MeetingListParams,
  type MeetingRecordingEntry,
} from '@/hooks/queries/use-weldmeet-queries';
import { useWorkspaceId } from '@/contexts/workspace-context';
import { buildMeetingShareUrl } from '@/lib/weldmeet/share-link';
import { getHistoryParticipants, getMeetingOrganizer } from '@/lib/weldmeet/meeting-people';
import { OrganizerCell, ParticipantsCell } from '../components/meeting-people-cells';
import { billableRecordingSeconds, isDeletableRecordingStatus } from '@/lib/weldmeet/recording';
import { RecordingStatusBadge } from '../components/recording-status-badge';
import {
  DeleteRecordingDialog,
  RecordingAiEstimateDialog,
  type RecordingAiKind,
} from '../components/recording-dialogs';
import { WEEK_STARTS_ON } from '@/app/weldcalendar/lib/calendar-format';
import { useCanManageMeeting } from '../components/use-can-manage-meeting';
import { useDownloadRecording } from '../components/use-recording-download';
import { copyText } from '@/lib/clipboard';

type MeetingWithRecording = Meeting & { recording?: MeetingRecordingEntry };

type HistoryPageStrings = { dateToday: string; dateYesterday: string };

/** "Today, 3:05 PM" / "Yesterday, ..." / "Sep 30, 3:05 PM" (with the year when it is not this one), in the UI's Intl locale. */
function formatMeetingDate(dateStr: string, strings: HistoryPageStrings, locale: string): string {
  const date = new Date(dateStr);
  const time = date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  if (isToday(date)) return strings.dateToday.replace('{time}', time);
  if (isYesterday(date)) return strings.dateYesterday.replace('{time}', time);
  return date.toLocaleString(locale, {
    // Without it, a meeting of last December reads as one of this month.
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' as const }),
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "1h 2m 3s" style label from a duration in seconds (hours omitted when 0), in the locale's narrow units. */
function formatDurationSeconds(secs: number, locale: string): string {
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const unit = (value: number, name: 'hour' | 'minute' | 'second') =>
    new Intl.NumberFormat(locale, { style: 'unit', unit: name, unitDisplay: 'narrow' }).format(value);
  const hours = h > 0 ? `${unit(h, 'hour')} ` : '';
  return `${hours}${unit(m, 'minute')} ${unit(s, 'second')}`;
}

/**
 * How long the meeting ran, in seconds: the latest session's duration, else the
 * recording's. 0 when neither is known.
 */
function getMeetingDurationSeconds(m: MeetingWithRecording): number {
  const fromSession = m.lastSession?.duration;
  if (fromSession && fromSession > 0) return fromSession;
  const rec = m.recording;
  if (rec?.duration) return rec.duration;
  if (rec?.startedAt && rec?.endedAt) {
    return Math.max(0, Math.floor((new Date(rec.endedAt).getTime() - new Date(rec.startedAt).getTime()) / 1000));
  }
  return 0;
}

/** When the meeting took place: its session start, else the scheduled slot, else creation. */
function getHistoryDateString(m: Meeting): string {
  return m.lastSession?.startedAt ?? m.scheduledStart ?? m.createdAt;
}

/** The newest session of each meeting wins (the list is not guaranteed to be ordered). */
function newestRecordingPerMeeting(recordings: MeetingRecordingEntry[]): Map<string, MeetingRecordingEntry> {
  const stamp = (r: MeetingRecordingEntry): number => {
    const value = r.startedAt ?? r.endedAt;
    return value ? new Date(value).getTime() : 0;
  };
  const map = new Map<string, MeetingRecordingEntry>();
  for (const rec of recordings) {
    const current = map.get(rec.meetingId);
    if (!current || stamp(rec) >= stamp(current)) map.set(rec.meetingId, rec);
  }
  return map;
}

interface DateBoundaries {
  /** A cancelled meeting keeps the date it was planned for, which can be ahead. */
  tomorrowStart: number;
  todayStart: number;
  yesterdayStart: number;
  thisWeekStart: number;
  lastWeekStart: number;
  thisMonthStart: number;
}

function getDateBoundaries(): DateBoundaries {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const today = now.getDate();
  // Midnight `days` from today, also across a change of clocks.
  const dayStart = (days: number) => new Date(year, month, today + days).getTime();
  const daysIntoWeek = (now.getDay() - WEEK_STARTS_ON + 7) % 7;
  return {
    tomorrowStart: dayStart(1),
    todayStart: dayStart(0),
    yesterdayStart: dayStart(-1),
    thisWeekStart: dayStart(-daysIntoWeek),
    lastWeekStart: dayStart(-daysIntoWeek - 7),
    thisMonthStart: new Date(year, month, 1).getTime(),
  };
}

type HistoryGroup = 'later' | 'today' | 'yesterday' | 'this-week' | 'last-week' | 'this-month' | 'older';

/**
 * The one group a meeting is listed under: the first that fits. The periods
 * overlap (yesterday can be in last week, and last week in last month), so
 * they can't be checked each on its own.
 */
function historyGroupOf(meeting: Meeting, bounds: DateBoundaries): HistoryGroup {
  const at = new Date(getHistoryDateString(meeting)).getTime();
  // A meeting cancelled before it took place is dated by its planned start, which can be ahead.
  if (at >= bounds.tomorrowStart) return 'later';
  if (at >= bounds.todayStart) return 'today';
  if (at >= bounds.yesterdayStart) return 'yesterday';
  if (at >= bounds.thisWeekStart) return 'this-week';
  if (at >= bounds.lastWeekStart) return 'last-week';
  if (at >= bounds.thisMonthStart) return 'this-month';
  return 'older';
}

type FilterMatcher = (m: MeetingWithRecording, value: string, bounds: DateBoundaries) => boolean;

function matchesParticipantCount(count: number, value: string): boolean {
  switch (value) {
    case '1': return count === 1;
    case '2-5': return count >= 2 && count <= 5;
    case '6-10': return count >= 6 && count <= 10;
    case '10+': return count > 10;
    default: return true;
  }
}

function matchesDurationBucket(dur: number, value: string): boolean {
  switch (value) {
    case 'short': return dur > 0 && dur < 900;
    case 'medium': return dur >= 900 && dur < 1800;
    case 'long': return dur >= 1800 && dur < 3600;
    case 'extended': return dur >= 3600;
    default: return true;
  }
}

function matchesDateBucket(time: number, value: string, b: DateBoundaries): boolean {
  switch (value) {
    case 'today': return time >= b.todayStart && time < b.tomorrowStart;
    case 'yesterday': return time >= b.yesterdayStart && time < b.todayStart;
    case 'this-week': return time >= b.thisWeekStart && time < b.yesterdayStart;
    case 'last-week': return time >= b.lastWeekStart && time < b.thisWeekStart;
    case 'this-month': return time >= b.thisMonthStart && time < b.lastWeekStart;
    case 'older': return time < b.thisMonthStart;
    default: return true;
  }
}

/** One predicate per filter field; the `is` / `is not` operator is applied by the caller. */
const FILTER_MATCHERS = new Map<string, FilterMatcher>([
  ['organizer', (m, value) => getMeetingOrganizer(m)?.userId === value],
  ['meetingType', (m, value) => m.meetingType === value],
  ['recorded', (m, value) => !!m.recording === (value === 'yes')],
  ['participants', (m, value) => matchesParticipantCount(getHistoryParticipants(m).length, value)],
  ['duration', (m, value) => matchesDurationBucket(getMeetingDurationSeconds(m), value)],
  ['date', (m, value, bounds) =>
    matchesDateBucket(new Date(getHistoryDateString(m)).getTime(), value, bounds)],
  ['accessType', (m, value) => m.accessType === value],
]);

function applyMeetingFilters(items: MeetingWithRecording[], filters: ActiveFilter[]): MeetingWithRecording[] {
  const bounds = getDateBoundaries();
  let result = items;
  for (const filter of filters) {
    if (!filter.operator || !filter.value) continue;
    const matcher = FILTER_MATCHERS.get(filter.field);
    if (!matcher) continue;
    const isOp = filter.operator === 'is';
    result = result.filter(m => matcher(m, filter.value, bounds) === isOp);
  }
  return result;
}

export interface MeetingHistoryListProps {
  /** Server-side scope for the meetings query. The page lists workspace-wide
      `view: 'history'` meetings; the tab scopes to an entity. */
  filter: MeetingListParams;
  /** Outer wrapper className. Defaults to the full-page shell. */
  className?: string;
  /** Overrides the empty state's default viewport-sized, centred box. */
  emptyStateClassName?: string;
}

export function MeetingHistoryList({ filter, className, emptyStateClassName }: Readonly<MeetingHistoryListProps>) {
  const t = getTranslations('weldmeet');
  const { intlLocale } = useDateLocale();
  const navigate = useRowNavigate();
  const [sortState, setSortState] = useState<SortState | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const { orgId } = useAuth();
  const canManage = useCanManageMeeting();
  const workspaceId = useWorkspaceId() || orgId;
  const [deleteRecordingTarget, setDeleteRecordingTarget] = useState<MeetingRecordingEntry | null>(null);
  const [aiTarget, setAiTarget] = useState<{ kind: RecordingAiKind; rec: MeetingRecordingEntry } | null>(null);

  // Fully qualified keys: this list also renders inside CRM object panels.
  const { can } = usePermissions();
  const canPlayRecordings = can('weldmeet:recordings:read');
  const canDeleteRecordings = can('weldmeet:recordings:delete');
  // Transcribe / summarize spend credits, so they need sessions:update on top of read.
  const canUseRecordingAi = canPlayRecordings && can('weldmeet:sessions:update');
  const { download: downloadRecording } = useDownloadRecording();

  const listParams = useMemo<MeetingListParams>(() => ({ ...filter, include: 'lastSession' }), [filter]);
  const { data, isLoading, isError, refetch } = useMeetings(listParams);
  const { data: recordings } = useRecordingsList();
  const { mutateAsync: deleteMeeting } = useDeleteMeeting();
  const { mutate: updateMeeting } = useUpdateMeeting();

  const handleRename = () => {
    const trimmed = renameDraft.trim();
    if (trimmed && renameId) {
      updateMeeting({ id: renameId, data: { title: trimmed } });
      toast.success(t.historyPage.actions.meetingRenamed);
    }
    setRenameId(null);
  };

  const recordingsByMeetingId = useMemo(() => {
    return newestRecordingPerMeeting(recordings ?? []);
  }, [recordings]);

  const meetings: MeetingWithRecording[] = useMemo(() => {
    if (!data) return [];
    return ((data.data ?? []) as Meeting[]).map((m) => ({
      ...m,
      recording: recordingsByMeetingId.get(m.id),
    }));
  }, [data, recordingsByMeetingId]);

  const organizerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of meetings) {
      const org = getMeetingOrganizer(m);
      if (org?.userId && org.name) map.set(org.userId, org.name);
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [meetings]);

  const filterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'organizer',
      label: t.historyPage.filters.organizer,
      options: organizerOptions,
      searchable: true,
    },
    {
      field: 'meetingType',
      label: t.historyPage.filters.type,
      options: [
        { value: 'video', label: t.historyPage.filters.video },
        { value: 'audio', label: t.historyPage.filters.audio },
      ],
    },
    {
      field: 'recorded',
      label: t.historyPage.filters.recording,
      options: [
        { value: 'yes', label: t.historyPage.filters.recorded },
        { value: 'no', label: t.historyPage.filters.notRecorded },
      ],
    },
    {
      field: 'participants',
      label: t.historyPage.filters.participants,
      options: [
        { value: '1', label: t.historyPage.filters.oneParticipant },
        { value: '2-5', label: t.historyPage.filters.twoToFive },
        { value: '6-10', label: t.historyPage.filters.sixToTen },
        { value: '10+', label: t.historyPage.filters.tenPlus },
      ],
    },
    {
      field: 'duration',
      label: t.historyPage.filters.duration,
      options: [
        { value: 'short', label: t.historyPage.filters.under15 },
        { value: 'medium', label: t.historyPage.filters.min15to30 },
        { value: 'long', label: t.historyPage.filters.min30to60 },
        { value: 'extended', label: t.historyPage.filters.over1h },
      ],
    },
    {
      field: 'date',
      label: t.historyPage.filters.date,
      options: [
        { value: 'today', label: t.historyPage.filters.today },
        { value: 'yesterday', label: t.historyPage.filters.yesterday },
        { value: 'this-week', label: t.historyPage.filters.thisWeek },
        { value: 'last-week', label: t.historyPage.filters.lastWeek },
        { value: 'this-month', label: t.historyPage.filters.thisMonth },
        { value: 'older', label: t.historyPage.filters.older },
      ],
    },
    {
      field: 'accessType',
      label: t.historyPage.filters.access,
      options: [
        { value: 'workspace', label: t.historyPage.filters.workspace },
        { value: 'invited_only', label: t.historyPage.filters.invitedOnly },
        { value: 'anyone_with_link', label: t.historyPage.filters.anyoneWithLink },
      ],
    },
  ], [organizerOptions, t]);

  const groupConfigs: GroupConfig<MeetingWithRecording>[] = useMemo(() => {
    const bounds = getDateBoundaries();
    const labels = t.historyPage.groups;
    const group = (id: HistoryGroup, label: string, sortOrder: number): GroupConfig<MeetingWithRecording> => ({
      id,
      label,
      sortOrder,
      filter: (m) => historyGroupOf(m, bounds) === id,
    });
    return [
      group('later', labels.later, 0),
      group('today', labels.today, 1),
      group('yesterday', labels.yesterday, 2),
      group('this-week', labels.thisWeek, 3),
      group('last-week', labels.lastWeek, 4),
      group('this-month', labels.thisMonth, 5),
      group('older', labels.older, 6),
    ];
  }, [t]);

  const handleSort = useCallback((columnId: string) => {
    setSortState(prev => {
      if (prev?.columnId === columnId) {
        if (prev.direction === 'asc') return { columnId, direction: 'desc' as const };
        return null;
      }
      return { columnId, direction: 'asc' as const };
    });
  }, []);

  const sortedMeetings = useMemo(() => {
    if (!sortState) return meetings;
    const { columnId, direction } = sortState;
    const dir = direction === 'asc' ? 1 : -1;

    return [...meetings].sort((a, b) => {
      switch (columnId) {
        case 'date': {
          const aTime = new Date(getHistoryDateString(a)).getTime();
          const bTime = new Date(getHistoryDateString(b)).getTime();
          return (aTime - bTime) * dir;
        }
        case 'attendees': {
          return (getHistoryParticipants(a).length - getHistoryParticipants(b).length) * dir;
        }
        case 'organizer': {
          const aName = getMeetingOrganizer(a)?.name ?? '';
          const bName = getMeetingOrganizer(b)?.name ?? '';
          return aName.localeCompare(bName) * dir;
        }
        case 'duration': {
          return (getMeetingDurationSeconds(a) - getMeetingDurationSeconds(b)) * dir;
        }
        default:
          return 0;
      }
    });
  }, [meetings, sortState]);

  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'meeting', header: t.historyPage.columns.meeting, width: 'min-w-[200px] flex-1' },
    { id: 'date', header: t.historyPage.columns.date, width: 'w-[180px]', sortable: true },
    { id: 'organizer', header: t.historyPage.columns.organizer, width: 'w-[190px]', sortable: true },
    { id: 'attendees', header: t.historyPage.columns.participants, width: 'w-[140px]', sortable: true },
    { id: 'duration', header: t.historyPage.columns.duration, width: 'w-[120px]', sortable: true },
  ], [t]);

  const renderRow = useCallback((meeting: MeetingWithRecording) => {
    const meetingTypeConfig = {
      video: { label: t.historyPage.filters.video, icon: VideoCameraIcon, color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950' },
      audio: { label: t.historyPage.filters.audio, icon: Phone, color: 'text-purple-600 dark:text-purple-400', bg: 'bg-purple-50 dark:bg-purple-950' },
    } as const;
    const type = meetingTypeConfig[meeting.meetingType as keyof typeof meetingTypeConfig] ?? meetingTypeConfig.video;
    const TypeIcon = type.icon;
    const dateStr = getHistoryDateString(meeting);
    const rec = meeting.recording;
    const durationSeconds = getMeetingDurationSeconds(meeting);
    const durationLabel = durationSeconds > 0 ? formatDurationSeconds(durationSeconds, intlLocale) : null;
    const shareUrl = buildMeetingShareUrl(workspaceId, meeting.joinCode);
    const openMeeting = () => navigate({ to: '/weldmeet/$meetingId', params: { meetingId: meeting.id } });

    return (
      <div
        key={meeting.id}
        className={cn(
          'relative flex items-center gap-6 px-4 py-3 hover:bg-gray-50 dark:hover:bg-secondary/50 cursor-pointer border-b border-gray-200/70 dark:border-border group',
          meeting.status === 'cancelled' && '[&>div]:opacity-50',
        )}
      >
        {/* Meeting (+ recording state) */}
        <div className="min-w-[200px] flex-1 flex items-center gap-2">
          <TypeIcon className={cn('h-4 w-4 shrink-0', type.color)} />
          <span className={cn(
            'min-w-0 truncate text-sm font-medium',
            meeting.status === 'cancelled' ? 'line-through text-muted-foreground' : 'text-gray-900 dark:text-foreground',
          )}>
            {meeting.title}
          </span>
          {rec && (
            <span className="shrink-0">
              <RecordingStatusBadge status={rec.recordingStatus} />
            </span>
          )}
        </div>

        {/* Date */}
        <div className="w-[180px]">
          <span className="text-sm tabular-nums">
            {formatMeetingDate(dateStr, t.historyPage, intlLocale)}
          </span>
        </div>

        {/* Organizer */}
        <div className="w-[190px]">
          <OrganizerCell organizer={getMeetingOrganizer(meeting)} />
        </div>

        {/* Participants: who joined, plus the organizer */}
        <div className="w-[140px]">
          <ParticipantsCell
            people={getHistoryParticipants(meeting)}
            countLabel={(count) => t.historyPage.participantCount.replace('{count}', String(count))}
          />
        </div>

        {/* Duration */}
        <div className="w-[120px]">
          {durationLabel ? (
            <span className="text-sm font-mono text-muted-foreground">{durationLabel}</span>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )}
        </div>

        {/* Actions */}
        <div className="relative z-[1] w-[40px] flex justify-end">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100 data-[state=open]:bg-accent">
                <EllipsisVertical className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuItem onClick={() => navigate({ to: '/weldmeet/$meetingId', params: { meetingId: meeting.id } })}>
                <ExternalLink className="h-3.5 w-3.5 mr-0.5" />
                {t.historyPage.actions.viewDetails}
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => {
                copyText(meeting.joinCode ?? '', () => toast.success(t.historyPage.actions.joinCodeCopied));
              }}>
                <Copy className="h-3.5 w-3.5 mr-0.5" />
                {t.historyPage.actions.copyJoinCode}
              </DropdownMenuItem>
              {shareUrl && (
                <DropdownMenuItem onClick={() => {
                  copyText(shareUrl, () => toast.success(t.historyPage.actions.meetingLinkCopied));
                }}>
                  <Link className="h-3.5 w-3.5 mr-0.5" />
                  {t.historyPage.actions.copyMeetingLink}
                </DropdownMenuItem>
              )}
              {canManage(meeting) && (
                <DropdownMenuItem onClick={() => { setRenameId(meeting.id); setRenameDraft(meeting.title); }}>
                  <Pencil className="h-3.5 w-3.5 mr-0.5" />
                  {t.historyPage.actions.rename}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => {
                void navigate({ to: '/weldmeet/new', search: { from: meeting.id } });
              }}>
                <CalendarPlus className="h-3.5 w-3.5 mr-0.5" />
                {t.historyPage.actions.scheduleAgain}
              </DropdownMenuItem>
              {rec?.recordingStatus === 'ready' && canPlayRecordings && (
                <DropdownMenuItem onClick={() => void downloadRecording(rec.sessionId)}>
                  <Download className="h-3.5 w-3.5 mr-0.5" />
                  {t.historyPage.actions.downloadRecording}
                </DropdownMenuItem>
              )}
              {rec?.recordingStatus === 'ready' && canUseRecordingAi && rec.hasAudio && !rec.hasTranscript && (
                <DropdownMenuItem onClick={() => setAiTarget({ kind: 'transcribe', rec })}>
                  <FileText className="h-3.5 w-3.5 mr-0.5" />
                  {t.recording.actions.transcribe}
                </DropdownMenuItem>
              )}
              {rec?.recordingStatus === 'ready' && canUseRecordingAi && rec.hasTranscript && !rec.hasSummary
                && rec.summaryStatus !== 'pending' && rec.summaryStatus !== 'processing' && (
                <DropdownMenuItem onClick={() => setAiTarget({ kind: 'summarize', rec })}>
                  <Sparkles className="h-3.5 w-3.5 mr-0.5" />
                  {t.recording.actions.summarize}
                </DropdownMenuItem>
              )}
              {rec && canDeleteRecordings && isDeletableRecordingStatus(rec.recordingStatus) && (
                <DropdownMenuItem
                  onClick={() => setDeleteRecordingTarget(rec)}
                  className="text-red-500 focus:text-red-500 focus:bg-red-500/10"
                >
                  <Trash2 className="h-3.5 w-3.5 mr-0.5 text-red-500" />
                  {t.recording.actions.delete}
                </DropdownMenuItem>
              )}
              {canManage(meeting) && (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onClick={() => {
                      deleteMeeting(meeting.id).then(
                        () => toast.success(t.historyPage.actions.meetingDeleted),
                        () => toast.error(t.historyPage.actions.meetingDeleteFailed),
                      );
                    }}
                    className="text-red-500 focus:text-red-500 focus:bg-red-500/10"
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-0.5 text-red-500" />
                    {t.historyPage.actions.deleteMeeting}
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        <button
          type="button"
          aria-label={meeting.title || t.historyPage.actions.viewDetails}
          onClick={openMeeting}
          data-row-overlay=""
          className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        />
      </div>
    );
  }, [navigate, t, intlLocale, deleteMeeting, workspaceId, canPlayRecordings, canDeleteRecordings, canUseRecordingAi, downloadRecording, canManage]);

  return (
    <div className={cn('flex-1 flex flex-col w-full min-h-0 h-full overflow-hidden', className)}>
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden subtle-scrollbar">
        {isError && !data ? (
          <div className="p-4">
            <ErrorState message={t.historyPage.loadFailed} onRetry={() => void refetch()} />
          </div>
        ) : (
        <EntityList<MeetingWithRecording>
          items={sortedMeetings}
          isLoading={isLoading}
          error={null}
          headerColumns={headerColumns}
          filters={filterConfigs}
          groups={groupConfigs}
          maxFilters={7}
          applyFilters={applyMeetingFilters}
          renderRow={renderRow}
          searchPlaceholder={t.historyPage.searchPlaceholder}
          searchFields={['title']}
          sortState={sortState}
          onSort={handleSort}
          columnGap="gap-6"
          topBarClassName="pt-2 pb-2"
          stickyOffset={0}
          emptyStateClassName={emptyStateClassName}
          emptyState={{
            icon: (
              <TabEmptyIllustration>
                <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ transform: 'perspective(600px) rotateY(-6deg) rotateX(4deg)' }}>
                  {/* Call window */}
                  <rect x="14" y="22" width="92" height="72" rx="7" className="fill-white dark:fill-white/[0.03] stroke-gray-200 dark:stroke-white/15" strokeWidth="1" />
                  {/* Participant tile 1 */}
                  <rect x="20" y="28" width="38" height="44" rx="4" className="fill-gray-50 dark:fill-white/[0.06] stroke-gray-200 dark:stroke-white/15" strokeWidth="0.8" />
                  <circle cx="39" cy="45" r="6" className="fill-gray-200 dark:fill-white/20" />
                  <path d="M28 72C28 62.5 32.5 57 39 57C45.5 57 50 62.5 50 72Z" className="fill-gray-200 dark:fill-white/20" />
                  {/* Participant tile 2 */}
                  <rect x="62" y="28" width="38" height="44" rx="4" className="fill-gray-50 dark:fill-white/[0.06] stroke-gray-200 dark:stroke-white/15" strokeWidth="0.8" />
                  <circle cx="81" cy="45" r="6" className="fill-gray-200 dark:fill-white/15" />
                  <path d="M70 72C70 62.5 74.5 57 81 57C87.5 57 92 62.5 92 72Z" className="fill-gray-200 dark:fill-white/15" />
                  {/* Call controls: mic, camera, leave */}
                  <circle cx="45" cy="83" r="4.5" className="fill-gray-100 dark:fill-white/[0.08] stroke-gray-200 dark:stroke-white/15" strokeWidth="0.8" />
                  <circle cx="58" cy="83" r="4.5" className="fill-gray-100 dark:fill-white/[0.08] stroke-gray-200 dark:stroke-white/15" strokeWidth="0.8" />
                  <rect x="66.5" y="78.5" width="14" height="9" rx="4.5" className="fill-gray-300 dark:fill-white/25" />
                </svg>
              </TabEmptyIllustration>
            ),
            title: t.historyPage.noMeetings,
            description: t.historyPage.noMeetingsHint,
          }}
          noResultsState={{
            title: t.historyPage.noResults,
            description: t.historyPage.noResultsHint,
          }}
        />
        )}
      </div>
      {/* Delete recording */}
      {deleteRecordingTarget && (
        <DeleteRecordingDialog
          open
          sessionId={deleteRecordingTarget.sessionId}
          onOpenChange={(open) => { if (!open) setDeleteRecordingTarget(null); }}
        />
      )}
      {/* Transcribe / summarize with a credit estimate */}
      {aiTarget && (
        <RecordingAiEstimateDialog
          open
          kind={aiTarget.kind}
          sessionId={aiTarget.rec.sessionId}
          seconds={billableRecordingSeconds({
            durationSeconds: aiTarget.rec.recordingDurationSeconds,
            sessionDurationSeconds: aiTarget.rec.duration,
          })}
          onOpenChange={(open) => { if (!open) setAiTarget(null); }}
        />
      )}
      {/* Rename dialog */}
      <Dialog open={!!renameId} onOpenChange={(open) => { if (!open) setRenameId(null); }}>
        <DialogContent className="sm:max-w-[400px]">
          <DialogHeader>
            <DialogTitle>{t.historyPage.renameMeeting.title}</DialogTitle>
            <DialogDescription className="sr-only">{t.historyPage.renameMeeting.description}</DialogDescription>
          </DialogHeader>
          <Input
            value={renameDraft}
            onChange={(e) => setRenameDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') handleRename(); }}
            placeholder={t.historyPage.renameMeeting.placeholder}
            autoFocus
          />
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameId(null)}>{t.historyPage.renameMeeting.cancel}</Button>
            <Button onClick={handleRename} disabled={!renameDraft.trim()}>{t.historyPage.renameMeeting.save}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
