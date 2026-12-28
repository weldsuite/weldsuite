import { Fragment, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { Archive, BellOff, Hash, MessageSquarePlus, Pencil, Phone, Plus, Trash2, Users, Video } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import { CountBadge } from '@weldsuite/ui/components/count-badge';
import { FilterButton } from '@weldsuite/ui/components/filter-button';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { SegmentedControl, type SegmentedOption } from '@weldsuite/ui/components/segmented-control';
import {
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from '@weldsuite/ui/components/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { getLocale } from '@weldsuite/i18n';
import { useTranslations } from '@weldsuite/i18n/client';
import { ConversationList as MailStyleList } from '@/components/shared/conversation-list/conversation-list';
import { ConversationListActionButton } from '@/components/shared/conversation-list/conversation-list-header';
import type { ConversationItem } from '@/components/shared/conversation-list/types';
import { MemberAvatar } from '@/components/member-avatar';
import { useI18n } from '@/lib/i18n/provider';
import { useUser } from '@/lib/auth';
import { Link, usePathname } from '@/lib/router';
import { useConversations } from '../hooks/use-conversations';
import { useActiveCallChannels } from '../hooks/use-active-call-channels';
import { getRecordChatTypeInfo, RECORD_CHATS_PAGE_PATH } from '../lib/record-chat-types';
import {
  filterConversations,
  isOpenConversation,
  validFilter,
  type ConversationEntry,
  type ConversationFilter,
  type ConversationVisibility,
} from '../lib/conversation-list';
import { useConversationActions, type ConversationAction } from './conversation-actions';
import { RecordLogoTile } from './record-logo-tile';

/** What the Filter button hides, kept across visits. */
const visibilityAtom = atomWithStorage<Required<ConversationVisibility>>(
  'weldchat.conversationList.visibility',
  { hideMuted: false, hideArchived: false },
  undefined,
  { getOnInit: true },
);

/** The kind of conversation the list was left on, kept across visits. */
const filterAtom = atomWithStorage<ConversationFilter>('weldchat.conversationList.filter', 'all', undefined, {
  getOnInit: true,
});

type ListText = ReturnType<typeof useI18n>['t']['weldchat']['conversationList'];

interface Self {
  id: string | null;
  name: string;
  email: string;
}

/**
 * WeldChat's conversation list, beside the open chat the way WeldMail's
 * message list sits beside a message, and drawn by the same component: every
 * channel, DM, group DM and followed record chat, newest first under date
 * headings. Filter narrows it to one kind, the unread ones or a section.
 */
export function ConversationList() {
  const { t } = useI18n();
  const st = useTranslations();
  const tx = t.weldchat.conversationList;
  const locale = getLocale();
  const pathname = usePathname() ?? '';
  const { user } = useUser();
  const { entries, isLoading, failed, retry, hasMoreRecordChats, loadMoreRecordChats, isLoadingMoreRecordChats } =
    useConversations();
  const activeCalls = useActiveCallChannels();
  const { sections, actionsFor, newChannel, newMessage, newGroup, newSection, renameSection, deleteSection } =
    useConversationActions();

  const [storedFilter, setFilter] = useAtom(filterAtom);
  const [visibility, setVisibility] = useAtom(visibilityAtom);
  const [search, setSearch] = useState('');
  const filter = validFilter(storedFilter, new Set(sections.map((s) => s.id)));
  const selectedSection = filter.startsWith('section:')
    ? sections.find((s) => `section:${s.id}` === filter)
    : undefined;
  const activeFilterCount =
    Number(filter !== 'all') + Number(visibility.hideMuted) + Number(visibility.hideArchived);

  const options = useMemo<SegmentedOption<ConversationFilter>[]>(
    () => [
      { value: 'all', label: tx.filters.all },
      { value: 'unread', label: tx.filters.unread },
      { value: 'channels', label: tx.filters.channels },
      { value: 'dms', label: tx.filters.dms },
      { value: 'groups', label: tx.filters.groups },
      { value: 'records', label: tx.filters.records },
      ...sections.map((s) => ({ value: `section:${s.id}` as const, label: s.name })),
    ],
    [tx, sections],
  );

  const visible = filterConversations(entries, filter, search, locale, visibility);
  const byId = new Map(visible.map((entry) => [entry.id, entry]));
  const self: Self = {
    id: user?.id ?? null,
    name: user?.fullName || user?.primaryEmailAddress?.emailAddress || '',
    email: user?.primaryEmailAddress?.emailAddress ?? '',
  };
  const now = new Date();
  const items = visible.map((entry) =>
    toItem(entry, {
      self,
      now,
      tx,
      avatar: recordLogo(entry, st) ?? personAvatar(entry, self),
      indicators: <Indicators entry={entry} call={activeCalls.get(entry.id)} tx={tx} />,
    }),
  );
  const selectedId = visible.find((entry) => isOpenConversation(pathname, entry.href))?.id;

  let emptyMessage: string = tx.emptyFiltered;
  if (entries.length === 0) emptyMessage = tx.emptyTitle;
  else if (search.trim()) emptyMessage = tx.emptySearch.replace('{query}', search.trim());
  else if (filter === 'unread') emptyMessage = tx.emptyUnread;

  const filterContent = (
    <Popover>
      <PopoverTrigger asChild>
        <FilterButton count={activeFilterCount}>{t.common.actions.filter}</FilterButton>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 p-3">
        <p aria-hidden="true" className="mb-2 text-xs font-medium text-muted-foreground">
          {tx.filterLabel}
        </p>
        <SegmentedControl variant="chips" options={options} value={filter} onChange={setFilter} ariaLabel={tx.filterLabel} />
        {selectedSection && (
          <div className="mt-2 flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 px-2 text-xs"
              onClick={() => renameSection(selectedSection)}
            >
              <Pencil className="size-3.5" aria-hidden="true" />
              {tx.renameSection}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1.5 px-2 text-xs text-destructive hover:text-destructive"
              onClick={() => deleteSection(selectedSection)}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              {tx.deleteSection}
            </Button>
          </div>
        )}
        <fieldset className="mt-3 space-y-2.5 border-t pt-3">
          <legend className="sr-only">{t.common.actions.filter}</legend>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={visibility.hideMuted}
              onCheckedChange={(checked) => setVisibility((v) => ({ ...v, hideMuted: checked === true }))}
            />
            {tx.hideMuted}
          </label>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={visibility.hideArchived}
              onCheckedChange={(checked) => setVisibility((v) => ({ ...v, hideArchived: checked === true }))}
            />
            {tx.hideArchived}
          </label>
        </fieldset>
      </PopoverContent>
    </Popover>
  );

  const action = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <ConversationListActionButton>{tx.newButton}</ConversationListActionButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => newChannel(selectedSection?.id)}>
          <Hash className="size-4" aria-hidden="true" />
          {tx.newChannel}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={newMessage}>
          <MessageSquarePlus className="size-4" aria-hidden="true" />
          {tx.newMessage}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={newGroup}>
          <Users className="size-4" aria-hidden="true" />
          {tx.newGroup}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={newSection}>
          <Plus className="size-4" aria-hidden="true" />
          {tx.newSection}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const footer =
    filter === 'records' ? (
      <div className="flex flex-col items-center gap-2 px-3 py-4">
        {hasMoreRecordChats && (
          <Button variant="outline" size="sm" onClick={loadMoreRecordChats} disabled={isLoadingMoreRecordChats}>
            {tx.loadMore}
          </Button>
        )}
        <Link
          href={RECORD_CHATS_PAGE_PATH}
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          {tx.browseRecordChats}
        </Link>
      </div>
    ) : null;

  return (
    <nav aria-label={tx.label} className="h-full min-h-0">
      <MailStyleList
        items={items}
        selectedId={selectedId}
        getItemUrl={(item) => byId.get(item.id)?.href ?? '/weldchat'}
        filterContent={filterContent}
        action={action}
        searchPlaceholder={tx.searchPlaceholder}
        // The list searches itself (names and last messages), so the shared
        // list leaves its rows as given.
        onSearchChange={setSearch}
        contextMenuItems={(item) => {
          const entry = byId.get(item.id);
          const actions = entry ? actionsFor(entry) : [];
          return actions.length > 0 ? <ActionItems actions={actions} /> : null;
        }}
        isLoading={isLoading}
        error={failed && entries.length === 0 ? t.common.labels.loadError : undefined}
        onRetry={retry}
        emptyMessage={emptyMessage}
        footer={footer}
        hideUnreadCount
        avatarInitials={1}
        subjectLines={2}
      />
    </nav>
  );
}

/** A conversation as a row of WeldMail's list: name, last message, then what kind of conversation it is. */
function toItem(
  entry: ConversationEntry,
  { self, now, tx, avatar, indicators }: { self: Self; now: Date; tx: ListText; avatar: ReactNode; indicators: ReactNode },
): ConversationItem {
  const unread = entry.unread && !entry.isMuted;
  return {
    id: entry.id,
    name: entry.name,
    ...avatarFor(entry, self),
    avatar,
    subject: entry.preview ?? tx.noMessages,
    // No line saying what kind of chat it is: a record's avatar is its app's logo.
    preview: '',
    date: entry.activityAt ? new Date(entry.activityAt) : now,
    isRead: !unread,
    isStarred: false,
    hasAttachments: false,
    labels: [],
    messageCount: 1,
    unreadCount: unread ? 1 : 0,
    indicators,
  };
}

/** A DM's avatar, drawn as in its chat's header and the directory. */
function personAvatar(entry: ConversationEntry, self: Self): ReactNode {
  if (entry.kind !== 'dm') return undefined;
  const other = entry.members[0];
  const person =
    entry.isSelf || !other
      ? { userId: self.id, name: self.name || entry.name, email: self.email }
      : { userId: other.userId, name: other.name || other.email || entry.name, email: other.email, picture: other.picture };
  return <MemberAvatar {...person} className="h-7 w-7" fallbackClassName="text-[11px]" />;
}

/** Whom a row's avatar shows: the other person of a DM, else the conversation's own initial. */
function avatarFor(entry: ConversationEntry, self: Self): Pick<ConversationItem, 'avatarPerson' | 'avatarUrl'> {
  if (entry.kind === 'dm') {
    const other = entry.members[0];
    if (entry.isSelf || !other) return { avatarPerson: { name: self.name || entry.name, email: self.email } };
    return { avatarPerson: { name: other.name ?? entry.name, email: other.email ?? '' }, avatarUrl: other.picture };
  }
  // An empty email looks up no member: the initial is the conversation's.
  return { avatarPerson: { name: entry.name, email: '' } };
}

/** A record chat's avatar: its app's logo on a tinted tile, named by the record's type. */
function recordLogo(entry: ConversationEntry, st: (key: string) => string): ReactNode {
  if (entry.kind !== 'record') return undefined;
  const info = getRecordChatTypeInfo(entry.recordType);
  if (!info) return undefined;
  return <RecordLogoTile logo={info.icon} label={st(info.labelKey)} />;
}

/** The small marks before a row's date: archived, muted, a live call, mentions. */
function Indicators({
  entry,
  call,
  tx,
}: Readonly<{ entry: ConversationEntry; call: 'voice' | 'video' | undefined; tx: ListText }>) {
  const CallIcon = call === 'video' ? Video : Phone;
  if (!entry.isArchived && !entry.isMuted && !call && entry.mentionCount <= 0) return null;
  return (
    <>
      {entry.isArchived && <Mark icon={Archive} label={tx.archived} />}
      {entry.isMuted && <Mark icon={BellOff} label={tx.muted} />}
      {call && <Mark icon={CallIcon} label={tx.callInProgress} className="text-green-600 dark:text-green-500" />}
      {entry.mentionCount > 0 && (
        <CountBadge
          className="h-4 min-w-4 text-[10px]"
          count={entry.mentionCount}
          label={tx.mentions.replace('{count}', String(entry.mentionCount))}
        />
      )}
    </>
  );
}

function Mark({
  icon: Icon,
  label,
  className,
}: Readonly<{ icon: ComponentType<{ className?: string }>; label: string; className?: string }>) {
  return (
    <span className={className ?? 'text-gray-400 dark:text-muted-foreground'}>
      <Icon className="h-3 w-3" aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** A conversation's actions as the rows of its right-click menu. */
function ActionItems({ actions }: Readonly<{ actions: ConversationAction[] }>) {
  return (
    <>
      {actions.map((action) => {
        const Icon = action.icon;
        const label = (
          <>
            <Icon className="size-4" aria-hidden="true" />
            {action.label}
          </>
        );
        return (
          <Fragment key={action.key}>
            {action.separatorBefore && <ContextMenuSeparator />}
            {action.children ? (
              <ContextMenuSub>
                <ContextMenuSubTrigger>{label}</ContextMenuSubTrigger>
                <ContextMenuSubContent>
                  <ActionItems actions={action.children} />
                </ContextMenuSubContent>
              </ContextMenuSub>
            ) : (
              <ContextMenuItem onSelect={action.onSelect} variant={action.destructive ? 'destructive' : 'default'}>
                {label}
              </ContextMenuItem>
            )}
          </Fragment>
        );
      })}
    </>
  );
}
