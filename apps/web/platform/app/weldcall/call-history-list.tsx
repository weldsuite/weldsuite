/**
 * `CallHistoryList` — the single source of truth for the call-history list UI.
 *
 * This is the EntityList (header columns, direction/status/recording filters,
 * date grouping, the per-call row, and the empty state) shared by BOTH:
 *   - the full-page WeldCall history view (`history/page.tsx`)
 *   - the Calls tab inside the CRM object panels (`calls-tab.tsx`)
 *
 * Keeping the list here means the two surfaces never drift: change a column,
 * a badge tone, or the row layout once and both update. Page-level chrome
 * (breadcrumbs, the scrolling box) stays in the page wrapper;
 * the tab supplies its own container. Everything visual about a call row is
 * defined here.
 */

import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useDeleteVoipCall } from '@/hooks/queries/use-voip-calls-queries';
import { isModuleOffered } from '@/lib/edition';
import { CallRecordingDialog, LinkCallDialog, hasCallRecording } from './call-row-dialogs';
import { useRouter, Link } from '@/lib/router';
import { getTranslations } from '@/lib/i18n';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import {
  PhoneIncoming,
  PhoneOutgoing,
  EllipsisVertical,
  FileText,
  Link2,
  Trash2,
  Play,
} from 'lucide-react';
import { format } from 'date-fns';
import { useCall } from '@/contexts/call-context';
import { TabEmptyIllustration } from '@/components/objects/_shared/tab-empty-state';
import {
  EntityList,
  type HeaderColumn,
  type FilterConfig,
  type GroupConfig,
  type ActiveFilter,
} from '@/components/entity-list';
import { cn } from '@/lib/utils';
import type { VoipCall } from '@/lib/api/domains/call-intelligence';

export function formatCallDuration(seconds?: number) {
  if (!seconds) return '--';
  const hours = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;

  if (hours > 0) {
    return `${hours}h ${mins}m ${secs}s`;
  }
  return `${mins}m ${secs}s`;
}

interface PhoneFormatRule {
  prefix: string;
  accepts: (length: number) => boolean;
  format: (cleaned: string) => string;
}

// Country-specific grouping rules, checked in order. `format` receives the
// cleaned number including its leading "+" and country code.
const PHONE_FORMAT_RULES: readonly PhoneFormatRule[] = [
  {
    prefix: '+1',
    accepts: (length) => length === 12,
    format: (c) => `+1 (${c.slice(2, 5)}) ${c.slice(5, 8)}-${c.slice(8)}`,
  },
  {
    prefix: '+44',
    accepts: (length) => length >= 12,
    format: (c) => {
      const national = c.slice(3);
      if (national.startsWith('7')) {
        return `+44 ${national.slice(0, 4)} ${national.slice(4, 7)} ${national.slice(7)}`;
      }
      return `+44 ${national.slice(0, 2)} ${national.slice(2, 6)} ${national.slice(6)}`;
    },
  },
  {
    prefix: '+31',
    accepts: (length) => length >= 11,
    format: (c) => {
      const national = c.slice(3);
      if (national.startsWith('6')) {
        return `+31 6 ${national.slice(1, 5)} ${national.slice(5)}`;
      }
      return `+31 ${national.slice(0, 2)} ${national.slice(2, 5)} ${national.slice(5)}`;
    },
  },
  {
    prefix: '+49',
    accepts: (length) => length >= 12,
    format: (c) => {
      const national = c.slice(3);
      if (national.startsWith('1')) {
        return `+49 ${national.slice(0, 3)} ${national.slice(3, 7)} ${national.slice(7)}`;
      }
      return `+49 ${national.slice(0, 2)} ${national.slice(2, 6)} ${national.slice(6)}`;
    },
  },
  {
    prefix: '+33',
    accepts: (length) => length === 12,
    format: (c) => {
      const national = c.slice(3);
      return `+33 ${national.slice(0, 1)} ${national.slice(1, 3)} ${national.slice(3, 5)} ${national.slice(5, 7)} ${national.slice(7)}`;
    },
  },
  {
    prefix: '+32',
    accepts: (length) => length >= 11,
    format: (c) => {
      const national = c.slice(3);
      return `+32 ${national.slice(0, 3)} ${national.slice(3, 5)} ${national.slice(5, 7)} ${national.slice(7)}`;
    },
  },
];

function formatGenericInternational(cleaned: string): string {
  const countryCode = cleaned.slice(0, cleaned.length > 12 ? 3 : 2);
  const rest = cleaned.slice(countryCode.length);
  const groups = rest.match(/.{1,4}/g) || [];
  return `${countryCode} ${groups.join(' ')}`;
}

export function formatPhoneNumber(number: string): string {
  if (!number) return '';
  const cleaned = number.replace(/[^\d+]/g, '');

  const rule = PHONE_FORMAT_RULES.find((r) => cleaned.startsWith(r.prefix) && r.accepts(cleaned.length));
  if (rule) return rule.format(cleaned);
  if (cleaned.startsWith('+') && cleaned.length > 7) return formatGenericInternational(cleaned);
  return number;
}

// Status configuration — color/bg tokens only; labels come from `weldmeet.weldcall.callHistory.status`
export const callStatusConfig: Record<string, { color: string; bg: string }> = {
  'initiated': { color: 'text-blue-600 dark:text-blue-400', bg: 'bg-blue-50 dark:bg-blue-950' },
  'ringing': { color: 'text-yellow-600 dark:text-yellow-400', bg: 'bg-yellow-50 dark:bg-yellow-950' },
  'answered': { color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950' },
  'bridged': { color: 'text-emerald-600 dark:text-emerald-400', bg: 'bg-emerald-50 dark:bg-emerald-950' },
  'recording': { color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950' },
  'completed': { color: 'text-gray-600 dark:text-muted-foreground', bg: 'bg-gray-100 dark:bg-secondary' },
  'failed': { color: 'text-red-600 dark:text-red-400', bg: 'bg-red-50 dark:bg-red-950' },
  'busy': { color: 'text-orange-600 dark:text-orange-400', bg: 'bg-orange-50 dark:bg-orange-950' },
  'no_answer': { color: 'text-gray-600 dark:text-muted-foreground', bg: 'bg-gray-100 dark:bg-secondary' },
  'canceled': { color: 'text-gray-600 dark:text-muted-foreground', bg: 'bg-gray-100 dark:bg-secondary' },
};

// Map API status keys to i18n keys in weldmeet.weldcall.callHistory.status
const statusToI18nKey: Record<string, string> = {
  initiated: 'initiated',
  ringing: 'ringing',
  answered: 'answered',
  bridged: 'bridged',
  recording: 'recording',
  completed: 'completed',
  failed: 'failed',
  busy: 'busy',
  no_answer: 'noAnswer',
  canceled: 'canceled',
};

function callDirectionLabel(direction: string | undefined, labels: { inbound: string; outbound: string; unknown: string }): string {
  const d = direction?.toLowerCase();
  if (d === 'inbound') return labels.inbound;
  if (d === 'outbound') return labels.outbound;
  return direction || labels.unknown;
}

export interface CallHistoryListProps {
  calls: VoipCall[];
  voipConfigured: boolean;
  /** Loading state forwarded to the EntityList skeleton. */
  isLoading?: boolean;
  /**
   * Page-level surfaces show a "Phone Settings" link in the toolbar. The
   * compact panel tab hides it. Defaults to shown.
   */
  showPhoneSettings?: boolean;
  /** Overrides the empty state's default viewport-sized, centred box. */
  emptyStateClassName?: string;
  /**
   * With `onSearchChange` the search runs on the server: `calls` are already
   * the calls that match `searchQuery`.
   */
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  /** More calls can be loaded; `onLoadMore` runs when the end of the list comes into view. */
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
}

/**
 * The columns, shared by the headings and the rows. The numbers take the room
 * there is; what doesn't fit beside them is left out, least important first,
 * by the width of the list itself (it also sits in narrow panels). In the
 * narrowest list the two numbers share one column. Widths are in px: a
 * formatted number needs about 130.
 */
const COLUMN = {
  direction: 'w-[100px] shrink-0 @max-[620px]/calls:w-4 @max-[620px]/calls:overflow-hidden',
  from: 'min-w-0 flex-1 truncate',
  to: 'min-w-0 flex-1 truncate @max-[530px]/calls:hidden',
  duration: 'w-[80px] shrink-0 @max-[830px]/calls:hidden',
  recording: 'w-[90px] shrink-0 @max-[930px]/calls:hidden',
  status: 'w-[100px] shrink-0 @max-[740px]/calls:hidden',
  date: 'w-[130px] shrink-0 whitespace-nowrap @max-[420px]/calls:w-[80px] @max-[420px]/calls:whitespace-normal',
} as const;

const PHONE_NUMBER_CLASS = 'block truncate font-mono text-sm text-gray-700 dark:text-muted-foreground';

export function CallHistoryList({
  calls,
  voipConfigured,
  isLoading = false,
  showPhoneSettings = true,
  emptyStateClassName,
  searchQuery,
  onSearchChange,
  hasMore,
  isLoadingMore,
  onLoadMore,
}: Readonly<CallHistoryListProps>) {
  const router = useRouter();
  const { setIsDialerOpen } = useCall();
  const t = getTranslations('weldmeet');
  const tc = t.weldcall.callHistory;
  const tw = getTranslations('weldcall');
  const { can } = usePermissions();
  const canLink = can('activities:update') && isModuleOffered('crm');
  const canDelete = can('activities:delete');
  const deleteCall = useDeleteVoipCall();
  // The call a row-menu action is open for.
  const [dialog, setDialog] = useState<{ action: 'play' | 'link' | 'delete'; call: VoipCall } | null>(null);
  const closeDialog = () => setDialog(null);

  const handleDelete = async (call: VoipCall) => {
    try {
      await deleteCall.mutateAsync(call.id);
      toast.success(t.weldcall.callDetail.callDeleted);
    } catch (error: unknown) {
      toast.error(error instanceof Error ? error.message : tw.errors.deleteFailed);
    }
    closeDialog();
  };

  const handleCallClick = useCallback((call: VoipCall) => {
    router.push(`/weldcall/${call.id}`);
  }, [router]);

  // Filter configurations
  const filterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'direction',
      label: tc.filters.direction,
      options: [
        { value: 'inbound', label: tc.filters.inbound },
        { value: 'outbound', label: tc.filters.outbound },
      ],
    },
    {
      field: 'status',
      label: tc.filters.status,
      options: Object.entries(callStatusConfig).map(([key]) => {
        const i18nKey = statusToI18nKey[key] as keyof typeof tc.status | undefined;
        const label = i18nKey ? tc.status[i18nKey] : key;
        return { value: key, label };
      }),
      getDisplayValue: (value) => {
        const i18nKey = statusToI18nKey[value] as keyof typeof tc.status | undefined;
        return i18nKey ? tc.status[i18nKey] : value;
      },
    },
    {
      field: 'recording',
      label: tc.filters.recording,
      options: [
        { value: 'yes', label: tc.filters.recorded },
        { value: 'no', label: tc.filters.notRecorded },
      ],
    },
  ], [tc]);

  // Group configurations - by date
  const groupConfigs: GroupConfig<VoipCall>[] = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfYesterday = new Date(startOfToday.getTime() - 24 * 60 * 60 * 1000);
    const startOfWeek = new Date(startOfToday.getTime() - 7 * 24 * 60 * 60 * 1000);

    return [
      {
        id: 'today',
        label: tc.groups.today,
        sortOrder: 1,
        filter: (call) => {
          const date = call.initiatedAt ? new Date(call.initiatedAt) : null;
          return date ? date >= startOfToday : false;
        },
      },
      {
        id: 'yesterday',
        label: tc.groups.yesterday,
        sortOrder: 2,
        filter: (call) => {
          const date = call.initiatedAt ? new Date(call.initiatedAt) : null;
          return date ? date >= startOfYesterday && date < startOfToday : false;
        },
      },
      {
        id: 'this-week',
        label: tc.groups.thisWeek,
        sortOrder: 3,
        filter: (call) => {
          const date = call.initiatedAt ? new Date(call.initiatedAt) : null;
          return date ? date >= startOfWeek && date < startOfYesterday : false;
        },
      },
      {
        id: 'older',
        label: tc.groups.older,
        sortOrder: 4,
        filter: (call) => {
          const date = call.initiatedAt ? new Date(call.initiatedAt) : null;
          return date ? date < startOfWeek : !call.initiatedAt;
        },
      },
    ];
  }, [tc]);

  // Apply filters function
  const applyFilters = useCallback((items: VoipCall[], filters: ActiveFilter[]) => {
    let result = items;

    filters.forEach(filter => {
      if (!filter.operator || !filter.value) return;

      if (filter.field === 'direction') {
        result = filter.operator === 'is'
          ? result.filter(c => c.direction?.toLowerCase() === filter.value)
          : result.filter(c => c.direction?.toLowerCase() !== filter.value);
      } else if (filter.field === 'status') {
        result = filter.operator === 'is'
          ? result.filter(c => c.status?.toLowerCase() === filter.value)
          : result.filter(c => c.status?.toLowerCase() !== filter.value);
      } else if (filter.field === 'recording') {
        const hasRecording = filter.value === 'yes';
        result = filter.operator === 'is'
          ? result.filter(c => c.isRecorded === hasRecording)
          : result.filter(c => c.isRecorded !== hasRecording);
      }
    });

    return result;
  }, []);

  // Header columns
  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'direction', header: tc.columns.direction, width: COLUMN.direction },
    { id: 'from', header: tc.columns.from, width: COLUMN.from },
    { id: 'to', header: tc.columns.to, width: COLUMN.to },
    { id: 'duration', header: tc.columns.duration, width: COLUMN.duration },
    { id: 'recording', header: tc.columns.recording, width: COLUMN.recording },
    { id: 'status', header: tc.columns.status, width: COLUMN.status },
    { id: 'date', header: tc.columns.date, width: COLUMN.date },
  ], [tc]);

  // Row renderer
  const renderCallRow = useCallback((call: VoipCall) => (
    <div
      key={call.id}
      className="relative flex items-center gap-4 px-4 py-3 border-b border-gray-200/70 dark:border-border group cursor-pointer hover:bg-gray-50 dark:hover:bg-secondary/50"
    >
      <button
        type="button"
        aria-label={`${tc.actions.viewDetails}: ${call.fromNumberFormatted || formatPhoneNumber(call.fromNumber || '')}`}
        onClick={() => handleCallClick(call)}
        data-row-overlay=""
        className="absolute inset-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      />
      {/* Direction */}
      <div className={cn(COLUMN.direction, 'flex items-center gap-2')}>
        {call.direction?.toLowerCase() === 'inbound' ? (
          <PhoneIncoming className="h-4 w-4 shrink-0 text-green-600" />
        ) : (
          <PhoneOutgoing className="h-4 w-4 shrink-0 text-blue-600" />
        )}
        <span className="text-sm">{callDirectionLabel(call.direction, tw.direction)}</span>
      </div>

      {/* From */}
      <div className={COLUMN.from}>
        <span className={PHONE_NUMBER_CLASS}>
          {call.fromNumberFormatted || formatPhoneNumber(call.fromNumber || '')}
        </span>
        {/* Both numbers in one column where there is no room for two. */}
        <span className={cn(PHONE_NUMBER_CLASS, 'hidden @max-[530px]/calls:block')}>
          <span aria-hidden="true">→ </span>
          {call.toNumberFormatted || formatPhoneNumber(call.toNumber || '')}
        </span>
      </div>

      {/* To */}
      <div className={COLUMN.to}>
        <span className={PHONE_NUMBER_CLASS}>
          {call.toNumberFormatted || formatPhoneNumber(call.toNumber || '')}
        </span>
      </div>

      {/* Duration */}
      <div className={cn(COLUMN.duration, 'whitespace-nowrap text-sm font-mono text-gray-500 dark:text-muted-foreground')}>
        <span>{formatCallDuration(call.duration)}</span>
      </div>

      {/* Recording */}
      <div className={COLUMN.recording}>
        {call.isRecorded ? (
          <span className="-translate-y-[1.5px] inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950">
            {tc.recordingBadge}
          </span>
        ) : (
          <span className="-translate-y-[1.5px] inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none text-gray-600 dark:text-muted-foreground bg-gray-100 dark:bg-secondary">
            {tc.noRecordingBadge}
          </span>
        )}
      </div>

      {/* Status */}
      <div className={COLUMN.status}>
        {(() => {
          const statusKey = call.status?.toLowerCase() || '';
          const status = callStatusConfig[statusKey];
          const i18nKey = statusToI18nKey[statusKey] as keyof typeof tc.status | undefined;
          const statusLabel = i18nKey ? tc.status[i18nKey] : (call.status || tc.status.unknown);
          return (
            <span className={cn(
              "-translate-y-[1.5px] inline-flex items-center h-[22px] px-2 rounded text-[12px] font-medium leading-none",
              status?.color || 'text-gray-600 dark:text-muted-foreground',
              status?.bg || 'bg-gray-100 dark:bg-secondary'
            )}>
              {statusLabel}
            </span>
          );
        })()}
      </div>

      {/* Date */}
      <div className={COLUMN.date}>
        {call.initiatedAt ? (
          <span className="text-sm tabular-nums">
            {/* The time goes under the day where there is no room beside it. */}
            <span className="whitespace-nowrap">{format(new Date(call.initiatedAt), 'yyyy-MM-dd')}</span>{' '}
            {format(new Date(call.initiatedAt), 'HH:mm')}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </div>

      {/* Actions */}
      <div className="relative w-[40px] shrink-0 @max-[420px]/calls:w-[28px] flex justify-end">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm" className="h-7 w-7 p-0 opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100 data-[state=open]:bg-accent" onClick={(e) => e.stopPropagation()}>
              <EllipsisVertical className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onClick={(e) => e.stopPropagation()}>
            <DropdownMenuItem onClick={() => handleCallClick(call)}>
              <FileText className="mr-0.5 h-4 w-4" />
              {tc.actions.viewDetails}
            </DropdownMenuItem>
            {hasCallRecording(call) && (
              <DropdownMenuItem onClick={() => setDialog({ action: 'play', call })}>
                <Play className="mr-0.5 h-4 w-4" />
                {tc.actions.playRecording}
              </DropdownMenuItem>
            )}
            {canLink && (
              <DropdownMenuItem onClick={() => setDialog({ action: 'link', call })}>
                <Link2 className="mr-0.5 h-4 w-4" />
                {tc.actions.linkToCrm}
              </DropdownMenuItem>
            )}
            {canDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => setDialog({ action: 'delete', call })}
                  className="text-red-600 hover:!bg-red-50 hover:!text-red-600 dark:text-red-400 dark:hover:!bg-red-950 dark:hover:!text-red-400"
                >
                  <Trash2 className="mr-0.5 h-4 w-4 text-red-600 dark:text-red-400" />
                  {tc.actions.delete}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  ), [handleCallClick, tc, tw, canLink, canDelete]);

  return (
    <div className="@container/calls">
    <EntityList<VoipCall>
      items={calls}
      isLoading={isLoading}
      error={null}
      headerColumns={headerColumns}
      filters={filterConfigs}
      groups={groupConfigs}
      maxFilters={5}
      applyFilters={applyFilters}
      renderRow={renderCallRow}
      searchPlaceholder={tc.searchPlaceholder}
      searchFields={['fromNumber', 'toNumber', 'fromNumberFormatted', 'toNumberFormatted']}
      searchQuery={searchQuery}
      onSearchChange={onSearchChange}
      hasMore={hasMore}
      isLoadingMore={isLoadingMore}
      onLoadMore={onLoadMore}
      actionButtons={
        showPhoneSettings ? (
          <Button variant="outline" size="sm" className="h-8 shadow-none text-muted-foreground" asChild>
            <Link href="/settings/apps/phone-numbers">
              {tc.phoneSettings}
            </Link>
          </Button>
        ) : undefined
      }
      createButton={{
        label: tc.makeCall,
        onClick: () => setIsDialerOpen(true),
      }}
      emptyStateClassName={emptyStateClassName}
      emptyState={{
        icon: (
          <TabEmptyIllustration>
            <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg">
              {/* Speech bubble body */}
              <path d="M30 18H90C94.4 18 98 21.6 98 26V66C98 70.4 94.4 74 90 74H56L42 88L42 74H30C25.6 74 22 70.4 22 66V26C22 21.6 25.6 18 30 18Z" className="fill-white dark:fill-white/[0.03]" />
              <path d="M30 18H90C94.4 18 98 21.6 98 26V66C98 70.4 94.4 74 90 74H56L42 88L42 74H30C25.6 74 22 70.4 22 66V26C22 21.6 25.6 18 30 18Z" className="stroke-gray-200 dark:stroke-white/15" strokeWidth="1" fill="none" />
              {/* Waveform bars */}
              <rect x="33" y="44" width="2.5" height="6" rx="1.25" className="fill-gray-200 dark:fill-white/20" opacity="0.4" />
              <rect x="38" y="41" width="2.5" height="12" rx="1.25" className="fill-gray-300 dark:fill-white/20" opacity="0.5" />
              <rect x="43" y="37" width="2.5" height="20" rx="1.25" className="fill-gray-300 dark:fill-white/20" opacity="0.65" />
              <rect x="48" y="40" width="2.5" height="14" rx="1.25" className="fill-gray-300 dark:fill-white/20" opacity="0.6" />
              <rect x="53" y="34" width="2.5" height="26" rx="1.25" className="fill-gray-300 dark:fill-white/20" opacity="0.7" />
              <rect x="58" y="39" width="2.5" height="16" rx="1.25" className="fill-gray-300 dark:fill-white/20" opacity="0.65" />
              <rect x="63" y="36" width="2.5" height="22" rx="1.25" className="fill-gray-300 dark:fill-white/20" opacity="0.7" />
              <rect x="68" y="40" width="2.5" height="14" rx="1.25" className="fill-gray-300 dark:fill-white/20" opacity="0.6" />
              <rect x="73" y="38" width="2.5" height="18" rx="1.25" className="fill-gray-200 dark:fill-white/20" opacity="0.5" />
              <rect x="78" y="42" width="2.5" height="10" rx="1.25" className="fill-gray-200 dark:fill-white/20" opacity="0.4" />
              <rect x="83" y="44" width="2.5" height="6" rx="1.25" className="fill-gray-200 dark:fill-white/20" opacity="0.3" />
              <rect x="88" y="45" width="2.5" height="4" rx="1.25" className="fill-gray-200 dark:fill-white/20" opacity="0.2" />
            </svg>
          </TabEmptyIllustration>
        ),
        title: tc.emptyState.title,
        description: voipConfigured
          ? tc.emptyState.descriptionConfigured
          : tc.emptyState.descriptionNotConfigured,
        action: voipConfigured ? {
          label: tc.makeCall,
          onClick: () => setIsDialerOpen(true),
        } : undefined,
      }}
      noResultsState={{
        title: tc.noResults.title,
        description: tc.noResults.description,
      }}
    />
    {dialog?.action === 'play' && <CallRecordingDialog call={dialog.call} onClose={closeDialog} />}
    {dialog?.action === 'link' && <LinkCallDialog call={dialog.call} onClose={closeDialog} />}
    <ConfirmDialog
      open={dialog?.action === 'delete'}
      onOpenChange={(open) => !open && closeDialog()}
      title={t.weldcall.callDetail.deleteCallTitle}
      description={t.weldcall.callDetail.deleteCallDescription}
      confirmLabel={tc.actions.delete}
      variant="destructive"
      onConfirm={async () => {
        if (dialog) await handleDelete(dialog.call);
      }}
    />
    </div>
  );
}
