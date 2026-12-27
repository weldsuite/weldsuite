
import { useState, useCallback, useRef, useEffect } from 'react';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useDebounce } from '@/hooks/use-debounce';
import { useTranslations } from '@weldsuite/i18n/client';
import { useI18n } from '@/lib/i18n/provider';
import { useDateLocale } from '@/lib/i18n/date-locale';
import { Avatar, AvatarFallback } from '@weldsuite/ui/components/avatar';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import {
  EllipsisVertical,
  Pause,
  Play,
  UserMinus,
  UserPlus,
  Search,
  ChevronLeft,
  ChevronRight,
  CheckCircle2,
  Clock,
  Mail,
  Reply,
  XCircle,
  CircleDot,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import {
  useSequenceEnrollments,
  usePauseEnrollment,
  useResumeEnrollment,
  useUnenrollCustomer,
  useEnrollCustomers,
} from '@/hooks/queries/use-sequences-queries';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@weldsuite/ui/components/popover';
import { Toggle } from '@weldsuite/ui/components/toggle';
import { EnrollCustomersDialog } from './enroll-customers-dialog';
import { EmptyStateIllustration } from '@/components/entity-list';
import { formatDuration } from '@/components/workflow-editor/lib/duration';
import type { SequenceEnrollment } from '@/lib/api/domains/weldcrm';
import {
  FIRST_PAGE,
  currentCursor,
  goNext,
  goPrevious,
  pageRange,
  type CursorStack,
} from '@/lib/api/cursor-paging';
import { classifyEnrollmentError, serverMessage, suppressedAddresses } from '../../sequence-errors';
import {
  getEnrollmentActivity,
  getStepDelaySeconds,
  getStepKind,
  getStepName,
} from './enrollment-progress';
import { getSendingLimitedVariant, type SendingLimitedVariant } from './enrollment-stop-reason';

interface PeopleTabProps {
  sequenceId: string;
  sequenceStatus: string;
  /** The sequence's steps, to say what each person is doing ("Waiting 1 hour"). */
  steps?: readonly unknown[];
}

const PAGE_SIZE = 25;
const NO_ENROLLMENTS: SequenceEnrollment[] = [];

/** Statuses a person can be enrolled again from: the run for them is over. */
const RE_ENROLLABLE_STATUSES: ReadonlySet<string> = new Set(['failed', 'unenrolled', 'completed']);

const statusIcons: Record<string, { icon: typeof CheckCircle2; color: string }> = {
  active: { icon: Clock, color: 'text-blue-500' },
  completed: { icon: CheckCircle2, color: 'text-green-500' },
  paused: { icon: Pause, color: 'text-yellow-500' },
  failed: { icon: XCircle, color: 'text-red-500' },
  pending: { icon: CircleDot, color: 'text-purple-500' },
  unenrolled: { icon: UserMinus, color: 'text-gray-400' },
};

function getCustomerName(enrollment: SequenceEnrollment): string {
  return (
    enrollment.customerFullName ||
    enrollment.customerCompanyName ||
    [enrollment.customerFirstName, enrollment.customerLastName].filter(Boolean).join(' ') ||
    enrollment.customerEmail ||
    'Unknown'
  );
}

const AVATAR_COLORS = [
  '#4F46E5', '#7C3AED', '#EC4899', '#EF4444', '#F97316',
  '#EAB308', '#22C55E', '#14B8A6', '#06B6D4', '#3B82F6',
];

function hashString(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = str.codePointAt(i)! + ((hash << 5) - hash);
  }
  return Math.abs(hash);
}

function getAvatarColor(name: string): string {
  return AVATAR_COLORS[hashString(name) % AVATAR_COLORS.length];
}

const NO_STEPS: readonly unknown[] = [];

/** What the workspace's sending limit did to an enrollment, in the list. */
const SENDING_LIMITED_STATUS_KEYS: Record<SendingLimitedVariant, string> = {
  paused: 'crm.peopleTab.statusDescSendingLimitedPaused',
  waiting: 'crm.peopleTab.statusDescSendingLimitedWaiting',
  stopped: 'crm.peopleTab.statusDescSendingLimitedStopped',
};

type Translate = ReturnType<typeof useTranslations>;

/** A run error in plain words when it is one the engine is known to give; the raw message otherwise. */
function friendlyEnrollmentError(message: string | null | undefined, t: Translate): string | null {
  switch (classifyEnrollmentError(message)) {
    case 'noRecipient':
      return t('crm.peopleTab.errorNoRecipient');
    case 'suppressed': {
      const address = suppressedAddresses(message);
      return address
        ? t('crm.peopleTab.errorSuppressedAddress', { address })
        : t('crm.peopleTab.errorSuppressed');
    }
    case 'stepUnavailable':
      return t('crm.peopleTab.errorStepUnavailable');
    default:
      return message || null;
  }
}
/** "Waiting 1 hour" / "Waiting" for a delay of unknown length. */
type DescribeWaiting = (seconds: number, withDuration: string, without: string) => string;

interface TimelineEvent {
  id: string;
  type: 'enrolled' | 'email' | 'delay' | 'step' | 'completed' | 'unenrolled' | 'failed' | 'paused';
  text: string;
  author?: string;
  timestamp: string;
  detail?: string;
}

/**
 * The timeline entry of a step the run has reached, said by what the step is
 * (not every step is an "Automated email"). A delay is recorded before it
 * sleeps, so the last one is still running while the person is active or paused.
 */
function stepTimelineEvent(
  enrollment: SequenceEnrollment,
  steps: readonly unknown[],
  i: number,
  t: Translate,
  describeWaiting: DescribeWaiting,
): TimelineEvent {
  const step = steps[i];
  const kind = getStepKind(step);
  const completedDetail = t('crm.peopleTab.timelineStepCompleted', { step: i + 1 });
  const base = { id: `step-${i}`, timestamp: enrollment.enrolledAt };
  if (kind === 'email') {
    return { ...base, type: 'email', text: t('crm.peopleTab.timelineAutomatedEmail'), detail: completedDetail };
  }
  if (kind === 'delay') {
    const seconds = getStepDelaySeconds(step);
    const isRunning = enrollment.status === 'active' || enrollment.status === 'paused';
    const stillWaiting = isRunning && i === enrollment.currentStepIndex - 1;
    return stillWaiting
      ? {
          ...base,
          type: 'delay',
          text: describeWaiting(seconds, 'crm.peopleTab.timelineWaiting', 'crm.peopleTab.statusDescWaiting'),
        }
      : {
          ...base,
          type: 'delay',
          text: describeWaiting(seconds, 'crm.peopleTab.timelineWaited', 'crm.peopleTab.timelineDelay'),
          detail: completedDetail,
        };
  }
  if (kind === 'condition') {
    return { ...base, type: 'step', text: t('crm.peopleTab.timelineConditionChecked'), detail: completedDetail };
  }
  return { ...base, type: 'step', text: getStepName(step) || completedDetail };
}

/** Why the sequence failed for this person, for the timeline. */
function failedTimelineText(
  enrollment: SequenceEnrollment,
  name: string,
  sendingLimited: boolean,
  t: Translate,
): string {
  if (sendingLimited) return t('crm.peopleTab.timelineSendingLimited', { name });
  const message = friendlyEnrollmentError(enrollment.errorMessage, t);
  if (message) {
    return t('crm.peopleTab.timelineSequenceFailed', { message });
  }
  return t('crm.peopleTab.timelineSequenceFailedNoMsg');
}

/** The timeline entry for where the enrollment ended up (completed, unenrolled, failed, paused), if any. */
function terminalTimelineEvent(enrollment: SequenceEnrollment, name: string, t: Translate): TimelineEvent | null {
  const { status } = enrollment;
  const sendingLimited = getSendingLimitedVariant(enrollment) !== null;
  if (status === 'completed' && enrollment.completedAt) {
    return {
      id: 'completed',
      type: 'completed',
      text: t('crm.peopleTab.timelineCompletedSequence', { name }),
      timestamp: enrollment.completedAt,
    };
  }
  if (status === 'unenrolled' && enrollment.unenrolledAt) {
    return {
      id: 'unenrolled',
      type: 'unenrolled',
      text: t('crm.peopleTab.timelineExitedSequence', { name }),
      timestamp: enrollment.unenrolledAt,
    };
  }
  if (status === 'failed') {
    return {
      id: 'failed',
      type: 'failed',
      text: failedTimelineText(enrollment, name, sendingLimited, t),
      timestamp: enrollment.failedAt || enrollment.enrolledAt,
    };
  }
  if (status === 'paused' && enrollment.pausedAt) {
    return {
      id: 'paused',
      type: 'paused',
      text: sendingLimited
        ? t('crm.peopleTab.timelineSendingLimited', { name })
        : t('crm.peopleTab.timelinePaused', { name }),
      timestamp: enrollment.pausedAt,
    };
  }
  return null;
}

/** A person's activity timeline: enrolled, one entry per step reached, then where they ended up. */
function buildTimelineEvents(
  enrollment: SequenceEnrollment,
  steps: readonly unknown[],
  t: Translate,
  describeWaiting: DescribeWaiting,
): TimelineEvent[] {
  const name = getCustomerName(enrollment);
  const events: TimelineEvent[] = [
    {
      id: 'enrolled',
      type: 'enrolled',
      text: t('crm.peopleTab.timelineEnrolledEvent', { name }),
      author: name,
      timestamp: enrollment.enrolledAt,
    },
  ];
  for (let i = 0; i < enrollment.currentStepIndex; i++) {
    events.push(stepTimelineEvent(enrollment, steps, i, t, describeWaiting));
  }
  const terminal = terminalTimelineEvent(enrollment, name, t);
  if (terminal) events.push(terminal);
  return events;
}

interface TimelineEventRowProps {
  event: TimelineEvent;
  isLast: boolean;
  /** Shown after the person's name on the enrolled entry. */
  enrolledLabel: string;
  /** When the event happened, relative to now. */
  timeLabel: string;
}

/** One entry of the activity timeline — matches the helpdesk activity timeline. */
function TimelineEventRow({ event, isLast, enrolledLabel, timeLabel }: Readonly<TimelineEventRowProps>) {
  const isNoteType =
    event.type === 'enrolled' || event.type === 'email' || event.type === 'delay' || event.type === 'step';

  if (isNoteType) {
    const noteIcons = {
      email: <Mail className="w-2.5 h-2.5 text-white" />,
      delay: <Clock className="w-2.5 h-2.5 text-white" />,
      step: <CircleDot className="w-2.5 h-2.5 text-white" />,
    };
    const noteColors = {
      enrolled: 'bg-emerald-500',
      email: 'bg-blue-500',
      delay: 'bg-amber-500',
      step: 'bg-slate-400',
    };
    return (
      <div className="flex">
        {/* Tree connector */}
        <div className="relative flex-shrink-0" style={{ width: 20 }}>
          <div
            className={cn(
              'relative z-10 w-5 h-5 rounded-md flex items-center justify-center text-white text-[9px] font-semibold',
              noteColors[event.type as keyof typeof noteColors]
            )}
            style={{ marginTop: 0 }}
          >
            {event.type === 'enrolled'
              ? (event.author || '?').charAt(0).toUpperCase()
              : noteIcons[event.type as keyof typeof noteIcons]
            }
          </div>
          {!isLast && (
            <div className="absolute bg-border" style={{ left: 9, top: 25, bottom: 5, width: 1 }} />
          )}
        </div>

        {/* Content */}
        <div className={cn('flex-1 min-w-0 pl-2.5', isLast ? '' : 'pb-7')}>
          <div className="flex items-baseline gap-1.5 mb-[7px]">
            {event.type === 'enrolled' ? (
              <>
                <span className="text-[14px] font-medium text-foreground">{event.author}</span>
                <span className="text-[14px] text-muted-foreground">{enrolledLabel}</span>
              </>
            ) : (
              <span className="text-[14px] font-medium text-foreground">{event.text}</span>
            )}
            <span className="flex-1" />
            <span className="text-[12px] text-muted-foreground/60 flex-shrink-0">
              {timeLabel}
            </span>
          </div>
          {event.detail && (
            <div className="rounded-lg border border-border px-3 py-2">
              <p className="text-[14px] leading-relaxed text-foreground whitespace-pre-wrap">
                {event.detail}
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  // System event (completed, unenrolled, failed, paused)
  const iconMap = {
    completed: <CheckCircle2 className="w-2.5 h-2.5 text-muted-foreground" />,
    unenrolled: <Reply className="w-2.5 h-2.5 text-muted-foreground" />,
    failed: <XCircle className="w-2.5 h-2.5 text-muted-foreground" />,
    paused: <Pause className="w-2.5 h-2.5 text-muted-foreground" />,
  };

  return (
    <div className="flex">
      {/* Tree connector */}
      <div className="relative flex-shrink-0" style={{ width: 20 }}>
        <div className="relative z-10 w-5 h-5 rounded-md flex items-center justify-center bg-muted" style={{ marginTop: 3 }}>
          {iconMap[event.type as keyof typeof iconMap]}
        </div>
        {!isLast && (
          <div className="absolute bg-border" style={{ left: 9, top: 28, bottom: 5, width: 1 }} />
        )}
      </div>

      {/* Content */}
      <div className={cn('flex-1 min-w-0 pl-2.5 flex items-start pt-0.5', isLast ? '' : 'pb-7')}>
        <p className="flex-1 text-[14px] text-muted-foreground">
          {event.text}
        </p>
        <span className="text-[12px] text-muted-foreground/60 flex-shrink-0 ml-3">
          {timeLabel}
        </span>
      </div>
    </div>
  );
}

export function PeopleTab({
  sequenceId,
  sequenceStatus,
  steps = NO_STEPS,
}: Readonly<PeopleTabProps>) {
  const t = useTranslations();
  const { language } = useI18n();
  const { intlLocale } = useDateLocale();
  // While the sequence is paused, people who are active or pending are held by it.
  const sequencePaused = sequenceStatus === 'paused';
  const durationLabels = useI18n().t.weldconnect.workflowEditorClient.nodeSummary.duration;

  /** "Waiting 1 hour" / "Waiting" for a delay of unknown length. */
  const describeWaiting = useCallback((seconds: number, withDuration: string, without: string): string => {
    const duration = formatDuration(seconds, durationLabels);
    return duration ? t(withDuration, { duration }) : t(without);
  }, [t, durationLabels]);

  /** What an active person is doing right now, from the step they are on. */
  const getActivityDescription = useCallback((enrollment: SequenceEnrollment): string => {
    const activity = getEnrollmentActivity(steps, enrollment.currentStepIndex);
    switch (activity.kind) {
      case 'waiting':
        return describeWaiting(activity.seconds, 'crm.peopleTab.statusDescWaitingFor', 'crm.peopleTab.statusDescWaiting');
      case 'email':
        return t('crm.peopleTab.statusDescSendingEmail');
      case 'condition':
        return t('crm.peopleTab.statusDescCheckingCondition');
      case 'step':
        return activity.name || t('crm.peopleTab.statusDescRunning');
      default:
        return t('crm.peopleTab.statusDescRunning');
    }
  }, [t, steps, describeWaiting]);

  /** The row's tooltip: the sending-limit hint, else a failed run's raw error. */
  const getStatusTitle = (enrollment: SequenceEnrollment): string | undefined => {
    if (getSendingLimitedVariant(enrollment)) return t('crm.peopleTab.sendingLimitedHint');
    if (enrollment.status === 'failed') return enrollment.errorMessage;
    return undefined;
  };

  const getStatusDescription = useCallback((enrollment: SequenceEnrollment): string => {
    if (sequencePaused && (enrollment.status === 'active' || enrollment.status === 'pending')) {
      return t('crm.peopleTab.statusDescSequencePaused');
    }
    const sendingLimited = getSendingLimitedVariant(enrollment);
    if (sendingLimited) return t(SENDING_LIMITED_STATUS_KEYS[sendingLimited]);
    if (enrollment.status === 'active') return getActivityDescription(enrollment);
    if (enrollment.status === 'completed') return t('crm.peopleTab.statusDescCompleted');
    if (enrollment.status === 'paused') return t('crm.peopleTab.statusDescPaused');
    if (enrollment.status === 'failed') return friendlyEnrollmentError(enrollment.errorMessage, t) || t('crm.peopleTab.statusFailed');
    if (enrollment.status === 'pending') return t('crm.peopleTab.statusDescPending');
    if (enrollment.status === 'unenrolled') return t('crm.peopleTab.statusDescUnenrolled');
    return enrollment.status;
  }, [t, getActivityDescription, sequencePaused]);

  const formatRelativeTime = useCallback((date?: string | null): string => {
    if (!date) return '';
    const now = new Date();
    const d = new Date(date);
    const diffMs = now.getTime() - d.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return t('crm.peopleTab.relativeTimeJustNow');
    const one = (n: number) => new Intl.PluralRules(language).select(n) === 'one';
    if (diffMins < 60) return !one(diffMins) ? t('crm.peopleTab.relativeTimeMinutesPlural', { count: diffMins }) : t('crm.peopleTab.relativeTimeMinutes', { count: diffMins });
    if (diffHours < 24) return !one(diffHours) ? t('crm.peopleTab.relativeTimeHoursPlural', { count: diffHours }) : t('crm.peopleTab.relativeTimeHours', { count: diffHours });
    if (diffDays < 30) return !one(diffDays) ? t('crm.peopleTab.relativeTimeDaysPlural', { count: diffDays }) : t('crm.peopleTab.relativeTimeDays', { count: diffDays });
    return d.toLocaleDateString(intlLocale, { month: 'short', day: 'numeric', year: 'numeric' });
  }, [t, language, intlLocale]);

  const [showEnrollDialog, setShowEnrollDialog] = useState(false);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  // Cursors of the pages visited: Previous pops, Next pushes the cursor the page returned.
  const [cursors, setCursors] = useState<CursorStack>(FIRST_PAGE);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  const debouncedSearch = useDebounce(search.trim(), 300);

  // A new search or status filter starts again at the first page.
  useEffect(() => {
    setCursors(FIRST_PAGE);
  }, [debouncedSearch, statusFilter]);

  const filters = {
    limit: PAGE_SIZE,
    cursor: currentCursor(cursors),
    status: statusFilter !== 'all' ? statusFilter : undefined,
    search: debouncedSearch || undefined,
  };

  // Refresh while the sequence is running so the run's progress shows up.
  const { data: enrollmentsData, isLoading } = useSequenceEnrollments(sequenceId, filters, {
    poll: sequenceStatus === 'active',
  });

  const enrollments = enrollmentsData?.data ?? NO_ENROLLMENTS;
  const pagination = enrollmentsData?.pagination;
  const range = pageRange(cursors, PAGE_SIZE, enrollments.length);
  const showPager = !!pagination && (cursors.length > 1 || pagination.hasMore);

  const pauseEnrollmentMut = usePauseEnrollment();
  const resumeEnrollmentMut = useResumeEnrollment();
  const unenrollCustomerMut = useUnenrollCustomer();
  const enrollMut = useEnrollCustomers();
  const [pendingUnenroll, setPendingUnenroll] = useState<SequenceEnrollment | null>(null);

  const selectedEnrollment = enrollments.find((e) => e.id === selectedId) || null;

  const handlePause = async (enrollmentId: string) => {
    try {
      await pauseEnrollmentMut.mutateAsync({ sequenceId, enrollmentId });
      toast.success(t('crm.peopleTab.pausedSuccess'));
    } catch (err) {
      toast.error(serverMessage(err, t('crm.peopleTab.pauseFailed')));
    }
  };

  const handleResume = async (enrollmentId: string) => {
    try {
      await resumeEnrollmentMut.mutateAsync({ sequenceId, enrollmentId });
      toast.success(t('crm.peopleTab.resumedSuccess'));
    } catch (err) {
      toast.error(serverMessage(err, t('crm.peopleTab.resumeFailed')));
    }
  };

  const handleUnenroll = async () => {
    if (!pendingUnenroll) return;
    try {
      await unenrollCustomerMut.mutateAsync({ sequenceId, enrollmentId: pendingUnenroll.id });
      toast.success(t('crm.peopleTab.unenrolledSuccess'));
    } catch (err) {
      toast.error(serverMessage(err, t('crm.peopleTab.unenrollFailed')));
    } finally {
      setPendingUnenroll(null);
    }
  };

  // Failed, unenrolled and completed people can go through the sequence again:
  // the API starts a fresh enrollment for them.
  const handleEnrollAgain = async (enrollment: SequenceEnrollment) => {
    const name = getCustomerName(enrollment);
    try {
      const result = await enrollMut.mutateAsync({ sequenceId, personIds: [enrollment.customerId] });
      if ((result.data?.enrolled ?? 0) > 0) {
        toast.success(t('crm.peopleTab.enrolledAgainSuccess', { name }));
      } else {
        toast.info(t('crm.peopleTab.enrollAgainAlready', { name }));
      }
    } catch (err) {
      toast.error(serverMessage(err, t('crm.peopleTab.enrollAgainFailed')));
    }
  };

  const handleEnrollComplete = () => {
    setShowEnrollDialog(false);
    setCursors(FIRST_PAGE);
  };

  return (
    // Too narrow for both (a phone, an upright tablet): the opened person takes the list's place.
    <div className="@container/people flex h-full">
      {/* Left panel — Recipients list */}
      <div
        className={cn(
          'w-full @3xl/people:w-[419px] @3xl/people:border-r border-border bg-white dark:bg-background flex-col flex-shrink-0 overflow-hidden',
          selectedEnrollment ? 'hidden @3xl/people:flex' : 'flex',
        )}
      >
        {/* Header — matches mail conversation list header */}
        <div className="flex items-center justify-between gap-2 px-4 h-[53px] border-b border-border flex-shrink-0">
          <div className="flex items-center gap-2">
            <Popover open={filterOpen} onOpenChange={setFilterOpen}>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    'h-8 text-sm px-3 shadow-none gap-1.5',
                    statusFilter !== 'all' ? 'text-foreground' : 'text-muted-foreground'
                  )}
                >
                  {t('crm.peopleTab.filterButton')}
                  {statusFilter !== 'all' && (
                    <span className="inline-flex items-center justify-center size-5 text-[10px] font-mono font-medium text-muted-foreground bg-muted border border-border rounded-md">
                      1
                    </span>
                  )}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-[272px] p-0">
                <div className="px-3 py-3">
                  <p className="text-xs font-medium text-muted-foreground mb-2">{t('crm.peopleTab.statusLabel')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      { key: 'active', label: t('crm.peopleTab.statusActive') },
                      { key: 'pending', label: t('crm.peopleTab.statusPending') },
                      { key: 'completed', label: t('crm.peopleTab.statusCompleted') },
                      { key: 'paused', label: t('crm.peopleTab.statusPaused') },
                      { key: 'failed', label: t('crm.peopleTab.statusFailed') },
                      { key: 'unenrolled', label: t('crm.peopleTab.statusUnenrolled') },
                    ].map(({ key, label }) => (
                      <Toggle
                        key={key}
                        size="sm"
                        variant="outline"
                        pressed={statusFilter === key}
                        onPressedChange={(pressed) => {
                          setStatusFilter(pressed ? key : 'all');
                        }}
                        className="h-7 px-2.5 text-xs shadow-none data-[state=on]:bg-primary data-[state=on]:text-primary-foreground data-[state=on]:border-primary"
                      >
                        {label}
                      </Toggle>
                    ))}
                  </div>
                </div>
              </PopoverContent>
            </Popover>
          </div>

          <div className="flex-1 flex items-center justify-end gap-2">
            {/* Search */}
            <div
              className="flex items-center overflow-hidden transition-[width] duration-200 ease-out"
              style={{ width: searchOpen ? 'calc(100% - 96px)' : '32px' }}
            >
              {!searchOpen ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 w-8 p-0 flex-shrink-0 shadow-none"
                  onClick={() => setSearchOpen(true)}
                >
                  <Search className="h-4 w-4" />
                </Button>
              ) : (
                <div className="relative w-full">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    placeholder={t('crm.peopleTab.searchPlaceholder')}
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onBlur={() => !search && setSearchOpen(false)}
                    className="h-8 w-full pl-8 pr-3 text-sm border border-border rounded-md bg-background focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* Enroll Button */}
            <Button
              size="sm"
              className="h-8 bg-primary text-primary-foreground hover:bg-primary/90 flex-shrink-0"
              onClick={() => setShowEnrollDialog(true)}
            >
              {t('crm.peopleTab.enrollButton')}
            </Button>
          </div>
        </div>

        {/* List */}
        <div
          className={cn('flex-1 overflow-y-auto px-1 md:px-0', isLoading && 'opacity-50')}
          style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(156, 163, 175, 0.3) transparent' }}
        >
          {enrollments.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center px-6">
              <h3 className="text-sm font-medium text-foreground mb-1">{t('crm.peopleTab.emptyTitle')}</h3>
              <p className="text-xs text-muted-foreground">
                {t('crm.peopleTab.emptyDescription')}
              </p>
            </div>
          ) : (
            enrollments.map((enrollment) => {
              const name = getCustomerName(enrollment);
              const heldBySequence =
                sequencePaused && (enrollment.status === 'active' || enrollment.status === 'pending');
              const statusKey = heldBySequence ? 'paused' : enrollment.status;
              const StatusIcon = statusIcons[statusKey]?.icon || CircleDot;
              const statusColor = statusIcons[statusKey]?.color || 'text-gray-400';
              const isSelected = selectedId === enrollment.id;

              return (
                <button
                  type="button"
                  key={enrollment.id}
                  onClick={() => setSelectedId(enrollment.id)}
                  className={cn(
                    'block w-full text-left border-b border-gray-100 dark:border-border transition-colors cursor-pointer',
                    isSelected ? 'bg-accent' : 'hover:bg-gray-50 dark:hover:bg-secondary'
                  )}
                >
                  <span className="block px-3 md:px-4 py-3">
                    <span className="flex items-start gap-2.5">
                      {/* Avatar */}
                      <span className="relative flex-shrink-0 mt-[3px]">
                        <Avatar className="w-7 h-7">
                          <AvatarFallback
                            className="text-white font-semibold text-xs"
                            style={{ backgroundColor: getAvatarColor(name) }}
                          >
                            {(name || '?').charAt(0).toUpperCase()}
                          </AvatarFallback>
                        </Avatar>
                      </span>

                      {/* Content */}
                      <span className="block flex-1 min-w-0">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-medium text-gray-900 dark:text-foreground truncate">
                            {name}
                          </span>
                          <span className="text-[11px] tabular-nums flex-shrink-0">
                            {formatRelativeTime(enrollment.enrolledAt)}
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 mt-px">
                          <StatusIcon className={cn('h-3 w-3 flex-shrink-0', statusColor)} />
                          <span
                            className="text-[13px] text-gray-400 dark:text-muted-foreground truncate"
                            title={getStatusTitle(enrollment)}
                          >
                            {getStatusDescription(enrollment)}
                          </span>
                        </span>
                      </span>
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Pagination: cursor paging, so there is no page count, only Previous / Next and the total. */}
        {showPager && pagination && (
          <div className="flex-shrink-0 border-t border-gray-200 dark:border-border px-3 md:px-4 py-2.5 md:py-3 bg-white dark:bg-background">
            <div className="flex items-center justify-between">
              <div className="text-xs text-gray-500 dark:text-muted-foreground tabular-nums">
                {t('crm.peopleTab.pageRange', {
                  from: range.from,
                  to: range.to,
                  total: Math.max(pagination.totalCount, range.to),
                })}
              </div>
              <div className="flex items-center gap-1">
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={cursors.length <= 1}
                  onClick={() => setCursors(goPrevious(cursors))}
                  aria-label={t('crm.peopleTab.pagePrevious')}
                  className="h-8 w-8 p-0"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={!pagination.hasMore || !pagination.cursor}
                  onClick={() => setCursors(goNext(cursors, pagination.cursor))}
                  aria-label={t('crm.peopleTab.pageNext')}
                  className="h-8 w-8 p-0"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Right panel — Activity timeline */}
      <div className={cn('flex-1 flex-col overflow-hidden', selectedEnrollment ? 'flex' : 'hidden @3xl/people:flex')}>
        {selectedEnrollment ? (
          <>
            {/* Person header */}
            <div className="flex items-center justify-between px-6 border-b border-border h-[53px]">
              <div className="flex items-center gap-3">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="-ml-3 h-8 w-8 @3xl/people:hidden"
                  onClick={() => setSelectedId(null)}
                  aria-label={t('common.actions.back')}
                >
                  <ChevronLeft className="h-5 w-5" />
                </Button>
                <Avatar className="w-7 h-7">
                  <AvatarFallback
                    className="text-white font-semibold text-[10px]"
                    style={{ backgroundColor: getAvatarColor(getCustomerName(selectedEnrollment)) }}
                  >
                    {(getCustomerName(selectedEnrollment) || '?').charAt(0).toUpperCase()}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-medium text-foreground">
                      {getCustomerName(selectedEnrollment)}
                    </span>
                    {selectedEnrollment.customerEmail && (
                      <span className="text-xs text-muted-foreground">
                        {selectedEnrollment.customerEmail}
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-8 w-8">
                    <EllipsisVertical className="h-4 w-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {selectedEnrollment.status === 'active' && (
                    <DropdownMenuItem onClick={() => handlePause(selectedEnrollment.id)}>
                      <Pause className="h-4 w-4 mr-2" />
                      {t('crm.peopleTab.menuPause')}
                    </DropdownMenuItem>
                  )}
                  {/* A person cannot be resumed while the sequence is paused: the API refuses until the sequence runs again. */}
                  {selectedEnrollment.status === 'paused' && !sequencePaused && (
                    <DropdownMenuItem onClick={() => handleResume(selectedEnrollment.id)}>
                      <Play className="h-4 w-4 mr-2" />
                      {t('crm.peopleTab.menuResume')}
                    </DropdownMenuItem>
                  )}
                  {RE_ENROLLABLE_STATUSES.has(selectedEnrollment.status) && (
                    <DropdownMenuItem onClick={() => handleEnrollAgain(selectedEnrollment)}>
                      <UserPlus className="h-4 w-4 mr-2" />
                      {t('crm.peopleTab.menuEnrollAgain')}
                    </DropdownMenuItem>
                  )}
                  {(selectedEnrollment.status === 'active' ||
                    selectedEnrollment.status === 'pending' ||
                    selectedEnrollment.status === 'paused') && (
                    <DropdownMenuItem
                      className="text-red-600"
                      onClick={() => setPendingUnenroll(selectedEnrollment)}
                    >
                      <UserMinus className="h-4 w-4 mr-2" />
                      {t('crm.peopleTab.menuUnenroll')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>

            {/* Timeline — matches helpdesk activity timeline */}
            <div className="flex-1 overflow-auto px-6 py-6">
              {getSendingLimitedVariant(selectedEnrollment) && (
                <p className="mb-5 rounded-lg border border-border bg-muted/40 px-3 py-2 text-[13px] text-muted-foreground">
                  {t('crm.peopleTab.sendingLimitedHint')}
                </p>
              )}
              <div>
                {buildTimelineEvents(selectedEnrollment, steps, t, describeWaiting).map((event, index, events) => (
                  <TimelineEventRow
                    key={event.id}
                    event={event}
                    isLast={index === events.length - 1}
                    enrolledLabel={t('crm.peopleTab.timelineEnrolled')}
                    timeLabel={formatRelativeTime(event.timestamp)}
                  />
                ))}
              </div>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <div className="flex flex-col items-center text-center">
              <EmptyStateIllustration>
                <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
                  <line x1="38" y1="20" x2="38" y2="100" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" strokeDasharray="4 3" />
                  <circle cx="38" cy="30" r="4" className="fill-white dark:fill-white/[0.03] stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" />
                  <rect x="50" y="28" width="36" height="3" rx="1.5" className="fill-gray-200 dark:fill-white/20" opacity="0.6" />
                  <circle cx="38" cy="52" r="4" className="fill-white dark:fill-white/[0.03] stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" />
                  <rect x="50" y="50" width="28" height="3" rx="1.5" className="fill-gray-200 dark:fill-white/20" opacity="0.5" />
                  <circle cx="38" cy="74" r="4" className="fill-white dark:fill-white/[0.03] stroke-gray-300 dark:stroke-white/20" strokeWidth="1.5" />
                  <rect x="50" y="72" width="32" height="3" rx="1.5" className="fill-gray-200 dark:fill-white/20" opacity="0.4" />
                  <circle cx="38" cy="96" r="4" className="fill-white dark:fill-white/[0.03] stroke-gray-200 dark:stroke-white/15" strokeWidth="1.5" />
                  <rect x="50" y="94" width="24" height="3" rx="1.5" className="fill-gray-200 dark:fill-white/20" opacity="0.3" />
                </svg>
              </EmptyStateIllustration>
              <h3 className="text-base font-semibold text-foreground mb-1">{t('crm.peopleTab.noRecipientSelectedTitle')}</h3>
              <p className="text-sm text-muted-foreground">
                {t('crm.peopleTab.noRecipientSelectedDescription')}
              </p>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={pendingUnenroll !== null}
        onOpenChange={(open) => {
          if (!open) setPendingUnenroll(null);
        }}
        title={t('crm.peopleTab.confirmUnenrollTitle', { name: pendingUnenroll ? getCustomerName(pendingUnenroll) : '' })}
        description={t('crm.peopleTab.confirmUnenrollDescription', {
          name: pendingUnenroll ? getCustomerName(pendingUnenroll) : '',
        })}
        variant="destructive"
        confirmLabel={t('crm.peopleTab.menuUnenroll')}
        loading={unenrollCustomerMut.isPending}
        onConfirm={handleUnenroll}
      />

      {/* Enroll Dialog */}
      <EnrollCustomersDialog
        open={showEnrollDialog}
        onOpenChange={setShowEnrollDialog}
        sequenceId={sequenceId}
        onComplete={handleEnrollComplete}
      />
    </div>
  );
}
