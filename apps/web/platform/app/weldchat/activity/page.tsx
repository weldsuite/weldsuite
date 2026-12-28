import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { AtSign, Check, CheckCheck, PhoneMissed, Reply, User, type LucideIcon } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { MemberAvatar } from '@/components/member-avatar';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { cn } from '@/lib/utils';
import { useBreadcrumbs } from '@/contexts/breadcrumb-context';
import { useNavigate } from '@tanstack/react-router';
import {
  useChatActivity,
  useMarkActivityRead,
} from '@/hooks/queries/use-weldchat-extras-queries';
import { useDmChannels, useWorkspaceMembers } from '@/hooks/queries/use-weldchat-queries';
import { renderChatTokens } from '../lib/render-tokens';
import { EntityMentionChip } from '../components/entity-mention-chip';
import { getTranslations } from '@/lib/i18n';
import { useTranslations } from '@weldsuite/i18n/client';
import type { ListActivityQuery, ActivityItem } from '@weldsuite/core-api-client/schemas/weldchat-activity';
import { activityChannelId } from '../lib/activity-conversation';
import {
  EmptyStateIllustration,
  EntityList,
  type ActiveFilter,
  type FilterConfig,
  type GroupConfig,
  type HeaderColumn,
} from '@/components/entity-list';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';

type ActivityFilter = NonNullable<ListActivityQuery['filter']>;

function renderWithMentions(text: string, membersMap: Map<string, string>, unknownUserLabel: string): ReactNode[] {
  return renderChatTokens(text, {
    renderUser: ({ userId, displayName }, key) => (
      <span
        key={key}
        className="inline-block bg-blue-50 dark:bg-blue-950 text-blue-600 dark:text-blue-400 rounded px-1.5 py-0.5 text-[12px] font-medium align-middle"
      >
        @{displayName ?? membersMap.get(userId) ?? unknownUserLabel}
      </span>
    ),
    renderEntity: ({ entityType, label, entityId }, key) => (
      <EntityMentionChip
        key={key}
        type={entityType}
        id={entityId}
        fallbackLabel={label}
      />
    ),
    renderText: (txt, key) => <span key={key}>{txt}</span>,
  });
}

function formatRelative(
  dateStr: string | null | undefined,
  st: (key: string, params?: Record<string, unknown>) => string,
): string {
  if (!dateStr) return '—';
  const date = new Date(dateStr);
  const diff = Date.now() - date.getTime();
  if (diff < 0) return st('sweep.weldchat.relativeTime.justNow');
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return st('sweep.weldchat.relativeTime.justNow');
  if (mins < 60) return st('sweep.weldchat.relativeTime.minutesAgo', { count: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return st('sweep.weldchat.relativeTime.hoursAgo', { count: hours });
  const days = Math.floor(hours / 24);
  if (days < 7) return st('sweep.weldchat.relativeTime.daysAgo', { count: days });
  return date.toLocaleDateString(getIntlLocale(getLocale()), { month: 'short', day: 'numeric' });
}

/**
 * Activity is what asks for your attention: mentions, replies in your threads
 * and missed calls. A DM's messages are not activity (they show in the DM), so
 * the server leaves them out of the feed.
 */
function activityCategory(type: string): 'mentions' | 'replies' | 'calls' | 'other' {
  const t = type.toLowerCase();
  if (t.includes('mention')) return 'mentions';
  if (t.includes('reply') || t.includes('thread')) return 'replies';
  if (t.includes('call')) return 'calls';
  return 'other';
}

/** A DM's message: not activity. */
const DM_MESSAGE_TYPE = 'chat_dm';

const CATEGORY_ICONS: Record<ReturnType<typeof activityCategory>, LucideIcon> = {
  mentions: AtSign,
  replies: Reply,
  calls: PhoneMissed,
  other: User,
};

export default function ActivityPage() {
  const t = getTranslations('weldchat');
  const st = useTranslations();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilters, setActiveFilters] = useState<ActiveFilter[]>([]);
  const [groupBy, setGroupBy] = useState<'type' | 'none'>('type');

  useBreadcrumbs([
    { label: st('sweep.weldchat.breadcrumb.chat'), href: '/weldchat' },
    { label: t.activity },
  ]);

  const serverFilter: ActivityFilter = useMemo(() => {
    const typeFilter = activeFilters.find(f => f.field === 'type' && f.operator === 'is');
    const v = typeFilter?.value as ActivityFilter | undefined;
    return v ?? 'all';
  }, [activeFilters]);

  const { data, isLoading, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useChatActivity(serverFilter);
  const { mutate: markRead } = useMarkActivityRead();
  const { data: membersData } = useWorkspaceMembers();
  // A DM has no channel name: it is named after who it is with, from the DM
  // list the sidebar has loaded (a DM with yourself keeps its own name).
  const { data: dmsData } = useDmChannels();
  const dmNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const dm of dmsData?.data ?? []) {
      const others = (dm.otherMembers ?? []).map((m) => m.name).filter(Boolean).join(', ');
      const name = others || dm.name;
      if (name) map.set(dm.id, name);
    }
    return map;
  }, [dmsData]);

  const membersMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const m of (membersData as { data?: Array<{ userId?: string; name?: string }> } | undefined)?.data ?? []) {
      if (m.userId && m.name) map.set(m.userId, m.name);
    }
    return map;
  }, [membersData]);

  const actorsMap = useMemo(() => {
    const map = new Map<string, { name: string | null; picture: string | null }>();
    for (const m of (membersData as { data?: Array<{ userId?: string; name?: string; picture?: string | null }> } | undefined)?.data ?? []) {
      if (m.userId) map.set(m.userId, { name: m.name ?? null, picture: m.picture ?? null });
    }
    return map;
  }, [membersData]);

  // The server leaves a DM's messages out of the feed; one a version behind
  // still sends them, so they are dropped here too.
  const allItems: ActivityItem[] = useMemo(
    () => (data?.pages ?? []).flatMap((page) => page?.data ?? []).filter((item) => item.type !== DM_MESSAGE_TYPE),
    [data],
  );

  const filteredItems = useMemo(() => {
    if (!searchQuery.trim()) return allItems;
    const q = searchQuery.toLowerCase();
    return allItems.filter(item =>
      item.title?.toLowerCase().includes(q) ||
      item.body?.toLowerCase().includes(q) ||
      item.actorName?.toLowerCase().includes(q) ||
      item.channelName?.toLowerCase().includes(q),
    );
  }, [allItems, searchQuery]);

  const filterConfigs: FilterConfig[] = useMemo(() => [
    {
      field: 'type',
      label: t.activityPage?.typeLabel,
      options: [
        { value: 'all', label: t.activityFilters?.all },
        { value: 'mentions', label: t.activityFilters?.mentions },
        { value: 'replies', label: t.activityFilters?.replies },
      ],
    },
  ], [t]);

  const groupConfigs: GroupConfig<ActivityItem>[] = useMemo(() => {
    if (groupBy === 'none') return [];
    return [
      {
        id: 'mentions',
        label: t.activityFilters?.mentions,
        filter: (item) => activityCategory(item.type) === 'mentions',
        sortOrder: 0,
      },
      {
        id: 'replies',
        label: t.activityFilters?.replies,
        filter: (item) => activityCategory(item.type) === 'replies',
        sortOrder: 1,
      },
      {
        id: 'calls',
        label: t.activityFilters.missedCalls,
        filter: (item) => activityCategory(item.type) === 'calls',
        sortOrder: 2,
      },
      {
        id: 'other',
        label: t.activityPage?.otherGroup,
        filter: (item) => activityCategory(item.type) === 'other',
        sortOrder: 3,
      },
    ];
  }, [groupBy, t]);

  const groupByOptions = [
    { value: 'type' as const, label: t.activityPage?.groupByType },
    { value: 'none' as const, label: t.activityPage?.groupByNone },
  ];
  const groupByLabel = groupByOptions.find(o => o.value === groupBy)?.label ?? (t.activityPage?.groupByType ?? 'Type');

  const groupByMenu = (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="h-8 text-sm px-3 shadow-none text-muted-foreground"
        >
          {t.activityPage.groupBy}: {groupByLabel}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-48 p-1">
        {groupByOptions.map(opt => (
          <Button
            key={opt.value}
            type="button"
            variant="ghost"
            onClick={() => setGroupBy(opt.value)}
            className={cn(
              'w-full flex items-center justify-between px-2 py-1.5 text-sm rounded hover:bg-muted',
              groupBy === opt.value && 'bg-muted',
            )}
          >
            <span>{opt.label}</span>
            {groupBy === opt.value && <Check className="h-3.5 w-3.5" />}
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );

  const headerColumns: HeaderColumn[] = useMemo(() => [
    { id: 'name', header: t.activityPage?.activityHeader, width: 'flex-1 min-w-0' },
    { id: 'channel', header: t.activityPage?.channelHeader, width: 'w-[160px] flex-shrink-0' },
    { id: 'last', header: t.activityPage?.whenHeader, width: 'w-[120px] flex-shrink-0' },
  ], [t]);

  const handleItemClick = useCallback((item: ActivityItem) => {
    if (!item.readAt) markRead(item.id);
    if (item.actionUrl) {
      navigate({ to: item.actionUrl } as unknown as Parameters<typeof navigate>[0]);
    } else if (item.channelId) {
      navigate({ to: '/weldchat/$channelId', params: { channelId: item.channelId } });
    }
  }, [markRead, navigate]);

  const renderRow = useCallback((item: ActivityItem) => {
    const isUnread = !item.readAt;
    const category = activityCategory(item.type);
    const CategoryIcon = CATEGORY_ICONS[category];

    // A DM by who it is with; a channel as #name.
    // A missed call's body is the push notification's "Tap to call back":
    // not shown here, where the row itself opens the conversation.
    const body = category === 'calls' ? null : item.body;
    const channelId = activityChannelId(item);
    const dmName = channelId ? dmNames.get(channelId) : undefined;
    const conversation = dmName ?? (item.channelName ? `#${item.channelName}` : null);

    const actor = item.actorId ? actorsMap.get(item.actorId) : undefined;
    const actorName = item.actorName ?? actor?.name ?? null;
    const actorAvatar = item.actorAvatarUrl ?? actor?.picture ?? null;

    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleItemClick(item)}
        // The standard list row (as on WeldHR's employees): 24px avatar 12px
        // (room for its badge) from a 14px medium name, the actions column setting the height.
        className={cn(
          'group relative flex w-full cursor-pointer items-center gap-4 border-b border-border/70 px-4 py-3 text-left text-sm transition-colors hover:bg-muted/40',
          isUnread && 'bg-blue-50/40 dark:bg-blue-950/20',
        )}
      >
        {isUnread && (
          <span className="absolute left-0 top-0 bottom-0 w-0.5 bg-blue-500 rounded-r" />
        )}

        <div className="flex min-w-0 flex-1 items-center gap-3">
          {/* Nudged up to the title line when a second line follows it. */}
          <div className={cn('relative flex-shrink-0', body && '-top-[6px]')}>
            <MemberAvatar
              userId={item.actorId}
              name={actorName}
              picture={actorAvatar}
              className="h-6 w-6"
              fallbackClassName="text-[10px]"
            />
            <span className="absolute -bottom-1.5 -right-2 h-[14px] w-[14px] rounded-full bg-background flex items-center justify-center">
              <CategoryIcon className="h-2.5 w-2.5 text-foreground" />
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className={cn('truncate', isUnread ? 'font-medium text-foreground' : 'text-foreground/80')}>
              {renderWithMentions(item.title, membersMap, st('sweep.weldchat.mentionAutocomplete.unknownUser'))}
              {item.channelName && !dmName && (
                <span className="font-normal text-muted-foreground"> {st('sweep.weldchat.bookmarksPanel.inChannel')} #{item.channelName}</span>
              )}
            </div>
            {body && (
              <div className="text-xs text-muted-foreground truncate mt-0.5">
                {renderWithMentions(body, membersMap, st('sweep.weldchat.mentionAutocomplete.unknownUser'))}
              </div>
            )}
          </div>
        </div>

        {/* On a phone the row is who said what and when; the title already names the channel. */}
        <div className="hidden w-[160px] flex-shrink-0 md:block">
          {conversation ? (
            <span className="text-sm text-gray-600 dark:text-muted-foreground truncate block">{conversation}</span>
          ) : (
            <span className="text-sm text-muted-foreground">—</span>
          )}
        </div>

        <div className="flex-shrink-0 self-start md:w-[120px] md:self-auto">
          <span className="text-xs leading-5 md:text-sm text-gray-600 dark:text-muted-foreground">
            {formatRelative(item.createdAt, st)}
          </span>
        </div>

        <div className="hidden h-7 w-[40px] flex-shrink-0 md:block" />
      </button>
    );
  }, [membersMap, actorsMap, dmNames, handleItemClick, st]);

  const actionButtons = (
    <Button
      variant="outline"
      size="sm"
      className="h-8 text-sm px-3 shadow-none text-muted-foreground"
      aria-label={t.markAllRead}
      onClick={() => markRead(undefined)}
    >
      <CheckCheck className="size-4 md:hidden" aria-hidden="true" />
      <span className="hidden md:inline">{t.markAllRead}</span>
    </Button>
  );

  if (isError && !data) {
    return (
      <div className="flex-1 p-6">
        <ErrorState onRetry={() => void refetch()} />
      </div>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto">
      <EntityList<ActivityItem>
        items={filteredItems}
        isLoading={isLoading}
        error={null}
        headerColumns={headerColumns}
        filters={filterConfigs}
        groups={groupConfigs}
        maxFilters={3}
        renderRow={renderRow}
        leftActionButtons={groupByMenu}
        actionButtons={actionButtons}
        searchPlaceholder={t.activityPage?.searchPlaceholder}
        searchFields={['title', 'body', 'actorName', 'channelName'] as (keyof ActivityItem)[]}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        activeFilters={activeFilters}
        onFiltersChange={setActiveFilters}
        hasMore={hasNextPage}
        isLoadingMore={isFetchingNextPage}
        onLoadMore={() => fetchNextPage()}
        emptyState={{
          icon: (
            <EmptyStateIllustration>
              <svg width="120" height="120" viewBox="0 0 120 120" fill="none" xmlns="http://www.w3.org/2000/svg" opacity="0.45">
                <circle cx="60" cy="60" r="36" className="fill-white dark:fill-white/[0.03] stroke-gray-300 dark:stroke-white/15" strokeWidth="1.2" />
                <path d="M60 42a18 18 0 1 0 0 36 18 18 0 0 0 0-36zm-1 9.6h2v9.6l8.4 5-1 1.7L59 62.6V51.6z" className="fill-gray-300 dark:fill-white/20" />
              </svg>
            </EmptyStateIllustration>
          ),
          title: t.activityEmpty,
          description: t.activityEmptyHint,
        }}
        noResultsState={{
          title: t.activityPage?.noActivityFound,
          description: t.activityPage?.noActivityFoundHint,
        }}
      />
    </div>
  );
}
