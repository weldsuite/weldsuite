/**
 * The conversation list next to an open chat (WeldMail's message list, for
 * conversations): every channel, DM, group DM and followed record chat as one
 * list, newest first, narrowed by the chips above it.
 *
 * Pure functions, so the list's rules are tested without rendering it.
 */
import type { ChatChannel, ChatChannelMember, RecordChatListItem } from '@/hooks/queries/use-weldchat-queries';
import { resolveOneToOneDmTarget } from './dm-links';
import { isRecordChatType, recordChatHref, type RecordChatType } from './record-chat-types';

export type ConversationKind = 'channel' | 'dm' | 'group' | 'record';

/** The kinds the type chips narrow the list to. */
type KindFilter = 'channels' | 'dms' | 'groups' | 'records';

/** A chip: everything, the unread ones, one kind, or the channels of one of the user's sections. */
export type ConversationFilter = 'all' | 'unread' | KindFilter | `section:${string}`;

const KIND_OF_FILTER: Record<KindFilter, ConversationKind> = {
  channels: 'channel',
  dms: 'dm',
  groups: 'group',
  records: 'record',
};

/** A DM conversation as `/chat-dm` lists it: a channel with the other members. */
export interface DmConversation extends ChatChannel {
  otherMembers?: ChatChannelMember[];
}

export interface ConversationEntry {
  /** The chat channel's id. */
  id: string;
  kind: ConversationKind;
  href: string;
  /** What the row shows as its name. */
  name: string;
  /** The newest message, as the server keeps it for the channel. */
  preview: string | null;
  /** When the conversation last had a message, or was created. */
  activityAt: string | null;
  unread: boolean;
  mentionCount: number;
  isMuted: boolean;
  /** Archived for everyone, or a record chat the user archived for themselves. */
  isArchived: boolean;
  /** A private channel (shown with a lock). */
  isPrivate: boolean;
  /** The section a channel is in; null for the default one and for other kinds. */
  sectionId: string | null;
  /** The other people of a DM or group DM. */
  members: ChatChannelMember[];
  /** A DM with yourself. */
  isSelf: boolean;
  recordType: RecordChatType | null;
  /** The record a record chat belongs to. */
  entityId: string | null;
  /** The row as the server sent it, for the actions that need more of it. */
  source: ChatChannel;
}

/** The words the entries need that come from the translations. */
export interface ConversationLabels {
  /** Name of a DM with yourself. */
  selfDm: string;
  /** A DM whose other member is unknown. */
  directMessage: string;
  /** A member without a name or email. */
  unknownMember: string;
  /** A group DM without names. */
  group: string;
}

export function hasUnreadMessages(ch: Pick<ChatChannel, 'lastMessageAt' | 'lastReadAt'>): boolean {
  return !!ch.lastMessageAt && (!ch.lastReadAt || new Date(ch.lastMessageAt) > new Date(ch.lastReadAt));
}

function preview(ch: ChatChannel): string | null {
  const text = ch.lastMessagePreview;
  return typeof text === 'string' && text.trim() ? text : null;
}

function common(ch: ChatChannel): Pick<
  ConversationEntry,
  'id' | 'preview' | 'activityAt' | 'unread' | 'mentionCount' | 'isMuted' | 'isArchived' | 'source'
> {
  return {
    id: ch.id,
    preview: preview(ch),
    activityAt: ch.lastMessageAt ?? ch.createdAt ?? null,
    unread: hasUnreadMessages(ch),
    mentionCount: ch.unreadMentionCount ?? 0,
    isMuted: !!ch.isMuted,
    isArchived: !!ch.isArchived || !!ch.isArchivedForMe,
    source: ch,
  };
}

function memberName(member: ChatChannelMember, labels: ConversationLabels): string {
  return member.name || member.email || labels.unknownMember;
}

function channelEntries(
  channels: readonly ChatChannel[],
  sectionOf: (channelId: string) => string | null,
): ConversationEntry[] {
  return channels
    .filter((ch) => ch.type !== 'dm' && ch.type !== 'entity')
    .map((ch) => ({
      ...common(ch),
      kind: 'channel' as const,
      href: `/weldchat/${ch.id}`,
      name: ch.name ?? '',
      isPrivate: ch.type === 'private',
      sectionId: sectionOf(ch.id),
      members: [],
      isSelf: false,
      recordType: null,
      entityId: null,
    }));
}

/** A 1:1 DM's name: the other person's, else the channel's, else "Direct message". */
function dmName(dm: DmConversation, other: ChatChannelMember | undefined, labels: ConversationLabels): string {
  const person = other ? memberName(other, labels) : '';
  return person || dm.name || labels.directMessage;
}

/**
 * DMs and group DMs. A DM with more than one other member is a group; one with
 * none is the user's DM with themselves. Two 1:1 DMs with the same person (an
 * old duplicate) show once, as the sidebar did.
 */
function dmEntries(
  dms: readonly DmConversation[],
  selfId: string | null,
  labels: ConversationLabels,
): ConversationEntry[] {
  const out: ConversationEntry[] = [];
  const seen = new Set<string>();
  for (const dm of dms) {
    const members = (dm.otherMembers ?? []).filter((m) => m?.userId);
    if (members.length > 1) {
      if (seen.has(dm.id)) continue;
      seen.add(dm.id);
      out.push({
        ...common(dm),
        kind: 'group',
        href: `/weldchat/dm/group/${dm.id}`,
        name: members.map((m) => memberName(m, labels)).join(', ') || dm.name || labels.group,
        isPrivate: false,
        sectionId: null,
        members,
        isSelf: false,
        recordType: null,
        entityId: null,
      });
      continue;
    }
    const target = resolveOneToOneDmTarget(dm, members, selfId);
    if (seen.has(target.key)) continue;
    seen.add(target.key);
    const other = members[0];
    out.push({
      ...common(dm),
      kind: 'dm',
      href: `/weldchat/dm/${target.key}`,
      name: target.isSelf ? labels.selfDm : dmName(dm, other, labels),
      isPrivate: false,
      sectionId: null,
      members,
      isSelf: target.isSelf,
      recordType: null,
      entityId: null,
    });
  }
  return out;
}

function recordEntries(chats: readonly RecordChatListItem[]): ConversationEntry[] {
  const seen = new Set<string>();
  const out: ConversationEntry[] = [];
  for (const chat of chats) {
    // A record type this deployment doesn't offer (a WeldBooks one without
    // `books-questions`) has no icon or panel here.
    if (seen.has(chat.id) || !isRecordChatType(chat.entityType)) continue;
    seen.add(chat.id);
    out.push({
      ...common(chat),
      kind: 'record',
      href: recordChatHref(chat.id),
      name: chat.entityDisplayName || chat.name || '',
      isPrivate: false,
      sectionId: null,
      members: [],
      isSelf: false,
      recordType: chat.entityType,
      entityId: chat.entityId,
    });
  }
  return out;
}

function activityTime(entry: ConversationEntry): number {
  const time = entry.activityAt ? Date.parse(entry.activityAt) : Number.NaN;
  return Number.isNaN(time) ? 0 : time;
}

/** Newest first; ties (and conversations without any activity) by name. */
export function compareByActivity(a: ConversationEntry, b: ConversationEntry): number {
  return activityTime(b) - activityTime(a) || a.name.localeCompare(b.name);
}

export interface ConversationSources {
  channels: readonly ChatChannel[];
  dms: readonly DmConversation[];
  recordChats: readonly RecordChatListItem[];
  /** The section a channel is in, or null. */
  sectionOf: (channelId: string) => string | null;
  selfId: string | null;
  labels: ConversationLabels;
}

/** Every conversation the user has, newest first. */
export function buildConversations({
  channels,
  dms,
  recordChats,
  sectionOf,
  selfId,
  labels,
}: ConversationSources): ConversationEntry[] {
  return [
    ...channelEntries(channels, sectionOf),
    ...dmEntries(dms, selfId, labels),
    ...recordEntries(recordChats),
  ].sort(compareByActivity);
}

export function matchesFilter(entry: ConversationEntry, filter: ConversationFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'unread') return entry.unread || entry.mentionCount > 0;
  if (filter.startsWith('section:')) {
    return entry.kind === 'channel' && entry.sectionId === filter.slice('section:'.length);
  }
  return entry.kind === KIND_OF_FILTER[filter as KindFilter];
}

/** What the list's Filter button hides, on top of the chip. */
export interface ConversationVisibility {
  hideMuted?: boolean;
  hideArchived?: boolean;
}

/** The conversations a chip, a search and the Filter button leave, in their order. */
export function filterConversations(
  entries: readonly ConversationEntry[],
  filter: ConversationFilter,
  search: string,
  locale?: string,
  { hideMuted = false, hideArchived = false }: ConversationVisibility = {},
): ConversationEntry[] {
  const query = search.trim().toLocaleLowerCase(locale);
  return entries.filter(
    (entry) =>
      matchesFilter(entry, filter) &&
      !(hideMuted && entry.isMuted) &&
      !(hideArchived && entry.isArchived) &&
      (!query ||
        entry.name.toLocaleLowerCase(locale).includes(query) ||
        !!entry.preview?.toLocaleLowerCase(locale).includes(query)),
  );
}

/** How many conversations have unread messages, muted ones left out: the sidebar's "Chats" count. */
export function countUnreadConversations(entries: readonly ConversationEntry[]): number {
  return entries.filter((entry) => !entry.isMuted && (entry.unread || entry.mentionCount > 0)).length;
}

/** A filter that names a section the user no longer has falls back to everything. */
export function validFilter(
  filter: ConversationFilter,
  sectionIds: ReadonlySet<string>,
): ConversationFilter {
  if (filter.startsWith('section:') && !sectionIds.has(filter.slice('section:'.length))) return 'all';
  return filter;
}

/** `pathname` shows the conversation at `href`, or one of its threads. */
export function isOpenConversation(pathname: string, href: string): boolean {
  const at = pathname.indexOf(href);
  if (at < 0) return false;
  const next = pathname.charAt(at + href.length);
  return next === '' || next === '/';
}
