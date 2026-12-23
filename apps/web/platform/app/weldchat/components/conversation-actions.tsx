import * as React from 'react';
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  FolderInput,
  FolderMinus,
  Settings,
  SquareArrowOutUpRight,
  Trash2,
  UserMinus,
  type LucideIcon,
} from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { useTranslations } from '@weldsuite/i18n/client';
import { useCreateIntent } from '@/hooks/use-create-intent';
import {
  useArchiveChannel,
  useChannels,
  useDeleteChannel,
  useDmChannels,
  useMuteChannel,
  useSetRecordChatArchived,
  useUnarchiveChannel,
  useUnfollowRecordChat,
} from '@/hooks/queries/use-weldchat-queries';
import { useObjectPanel } from '@/components/object-panel';
import { usePathname, useRouter } from '@/lib/router';
import { useChatSections, type ChatSection } from '../hooks/use-chat-sections';
import { getRecordChatTypeInfo, openRecordPanel } from '../lib/record-chat-types';
import { isOpenConversation, type ConversationEntry } from '../lib/conversation-list';
import type { GroupSettingsTarget } from './group-settings-dialog';

// Dialogs load when they open; they're not needed to show the list.
const ChannelCreateDialog = React.lazy(() =>
  import('./channel-create-dialog').then((m) => ({ default: m.ChannelCreateDialog })),
);
const DmCreateDialog = React.lazy(() => import('./dm-create-dialog').then((m) => ({ default: m.DmCreateDialog })));
const SectionCreateDialog = React.lazy(() =>
  import('./section-create-dialog').then((m) => ({ default: m.SectionCreateDialog })),
);
const SectionRenameDialog = React.lazy(() =>
  import('./section-rename-dialog').then((m) => ({ default: m.SectionRenameDialog })),
);
const GroupSettingsDialog = React.lazy(() =>
  import('./group-settings-dialog').then((m) => ({ default: m.GroupSettingsDialog })),
);

/** One action of a conversation's menu (its ⋯ button and its right-click menu). */
export interface ConversationAction {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect?: () => void;
  destructive?: boolean;
  separatorBefore?: boolean;
  /** A submenu ("Move to section"). */
  children?: ConversationAction[];
}

interface PendingConversation {
  id: string;
  name: string;
  href: string;
  kind: 'channel' | 'dm';
}

interface ConversationActionsValue {
  sections: ChatSection[];
  channelSectionMap: Record<string, string | null | undefined>;
  actionsFor: (entry: ConversationEntry) => ConversationAction[];
  /** Opens the new-channel dialog; a channel made from it goes into `sectionId`. */
  newChannel: (sectionId?: string | null) => void;
  newMessage: () => void;
  newGroup: () => void;
  newSection: () => void;
  renameSection: (section: ChatSection) => void;
  deleteSection: (section: ChatSection) => void;
}

const ConversationActionsContext = React.createContext<ConversationActionsValue | null>(null);

export function useConversationActions(): ConversationActionsValue {
  const value = React.useContext(ConversationActionsContext);
  if (!value) throw new Error('useConversationActions must be used inside ConversationActionsProvider');
  return value;
}

/** Translation keys of the confirmations, per kind of conversation. */
const CONFIRM_KEYS = {
  delete: {
    dm: { title: 'sweep.weldchat.sidebar.deleteDmTitle', description: 'sweep.weldchat.sidebar.deleteDmDescription' },
    channel: {
      title: 'sweep.weldchat.sidebar.deleteChannelTitle',
      description: 'sweep.weldchat.sidebar.deleteChannelDescription',
    },
  },
  archive: {
    dm: { title: 'sweep.weldchat.sidebar.archiveDmTitle', description: 'sweep.weldchat.sidebar.archiveDmDescription' },
    channel: {
      title: 'sweep.weldchat.sidebar.archiveChannelTitle',
      description: 'sweep.weldchat.sidebar.archiveChannelDescription',
    },
  },
} as const;

/**
 * The settings dialog's conversation as the lists hold it now, so a change
 * made in the dialog (a mute, a rename) shows in it straight away.
 */
function withLiveChannel(target: GroupSettingsTarget, live: ReadonlyArray<{ id: string }>): GroupSettingsTarget {
  const id = target.groupKey.slice('channel:'.length);
  const found = live.find((ch) => ch.id === id);
  return found ? { ...target, channels: [found as GroupSettingsTarget['channels'][number]] } : target;
}

/**
 * Archive or Unarchive for a record chat. It looks at the user's own archive,
 * not at one an owner set for everyone, which this action can't undo.
 */
function recordArchiveAction(
  entry: ConversationEntry,
  t: (key: string) => string,
  setArchived: (isArchived: boolean) => void,
): ConversationAction {
  const isArchived = !!entry.source.isArchivedForMe;
  return {
    key: isArchived ? 'unarchive' : 'archive',
    label: t(isArchived ? 'sweep.weldchat.sidebar.unarchive' : 'sweep.weldchat.sidebar.archive'),
    icon: isArchived ? ArchiveRestore : Archive,
    separatorBefore: true,
    onSelect: () => setArchived(!isArchived),
  };
}

/**
 * What can be done to a conversation, and the dialogs that do it: the actions
 * of the conversation list's rows, its New menu and its section chips. Lives
 * in the WeldChat layout, so the command palette's "New channel" / "New
 * message" (`?new=channel`, `?new=dm`) work on every WeldChat page.
 */
export function ConversationActionsProvider({ children }: Readonly<{ children: React.ReactNode }>) {
  const st = useTranslations();
  const pathname = usePathname() ?? '';
  const { replace: replaceRoute, push: pushRoute } = useRouter();
  const { open: openObjectPanel } = useObjectPanel();

  const [showNewChannel, setShowNewChannel] = React.useState(false);
  const [showNewDm, setShowNewDm] = React.useState(false);
  /** The New message dialog asks for a group (New group). */
  const [newDmMode, setNewDmMode] = React.useState<'message' | 'group'>('message');
  const [showNewSection, setShowNewSection] = React.useState(false);
  const [renaming, setRenaming] = React.useState<ChatSection | null>(null);
  const [pendingSectionDelete, setPendingSectionDelete] = React.useState<ChatSection | null>(null);
  const [pendingDelete, setPendingDelete] = React.useState<PendingConversation | null>(null);
  const [pendingArchive, setPendingArchive] = React.useState<PendingConversation | null>(null);
  const [settingsTarget, setSettingsTarget] = React.useState<GroupSettingsTarget | null>(null);
  /** The section a channel made from the New channel dialog goes into. */
  const [pendingSectionId, setPendingSectionId] = React.useState<string | null>(null);

  useCreateIntent(() => setShowNewChannel(true), { kind: 'channel' });
  useCreateIntent(() => {
    setNewDmMode('message');
    setShowNewDm(true);
  }, { kind: 'dm' });

  const { sections, channelSectionMap, createSection, deleteSection, renameSection, moveChannelToSection } =
    useChatSections();
  const { mutate: muteChannel } = useMuteChannel();
  const { mutate: deleteChannel, isPending: isDeleting } = useDeleteChannel();
  const { mutate: archiveChannel, isPending: isArchiving } = useArchiveChannel();
  const { mutate: unarchiveChannel } = useUnarchiveChannel();
  const { mutate: unfollowRecordChat } = useUnfollowRecordChat();
  const { mutate: setRecordChatArchived } = useSetRecordChatArchived();

  const newChannel = React.useCallback((sectionId?: string | null) => {
    setPendingSectionId(sectionId ?? null);
    setShowNewChannel(true);
  }, []);

  const { data: channelsData } = useChannels();
  const { data: dmsData } = useDmChannels();

  // A channel made while a section was asked for goes into that section once
  // it shows up in the channel list.
  const knownIds = React.useRef<Set<string> | null>(null);
  React.useEffect(() => {
    const ids = new Set((channelsData?.data ?? []).map((ch) => ch.id));
    if (pendingSectionId && knownIds.current) {
      const created = [...ids].find((id) => !knownIds.current?.has(id));
      if (created) {
        moveChannelToSection(created, pendingSectionId);
        setPendingSectionId(null);
      }
    }
    knownIds.current = ids;
  }, [channelsData, pendingSectionId, moveChannelToSection]);

  const actionsFor = React.useCallback(
    (entry: ConversationEntry): ConversationAction[] => {
      const mute: ConversationAction = {
        key: 'mute',
        label: entry.isMuted ? st('sweep.weldchat.sidebar.unmute') : st('sweep.weldchat.sidebar.mute'),
        icon: entry.isMuted ? Bell : BellOff,
        onSelect: () => muteChannel({ channelId: entry.id, mute: !entry.isMuted }),
      };

      if (entry.kind === 'record') {
        const info = getRecordChatTypeInfo(entry.recordType);
        const recordType = entry.recordType;
        const entityId = entry.entityId;
        const record: ConversationAction[] =
          info && recordType && entityId
            ? [
                {
                  key: 'open-record',
                  label: st(info.openLabelKey),
                  // Lucide's square-arrow-up-right-exit (its newer name).
                  icon: SquareArrowOutUpRight,
                  onSelect: () => openRecordPanel(openObjectPanel, recordType, entityId, pushRoute),
                },
                {
                  key: 'unfollow',
                  label: st('sweep.weldchat.recordChats.unfollow'),
                  icon: UserMinus,
                  onSelect: () =>
                    unfollowRecordChat(
                      { entityType: recordType, entityId, channelId: entry.id },
                      { onError: () => toast.error(st('sweep.weldchat.recordChats.unfollowFailed')) },
                    ),
                },
                recordArchiveAction(entry, st, (isArchived) =>
                  setRecordChatArchived(
                    { entityType: recordType, entityId, channelId: entry.id, isArchived },
                    { onError: () => toast.error(st('sweep.weldchat.recordChats.archiveFailed')) },
                  ),
                ),
              ]
            : [];
        return [mute, ...record];
      }

      const kind: PendingConversation['kind'] = entry.kind === 'channel' ? 'channel' : 'dm';
      const pending: PendingConversation = { id: entry.id, name: entry.name, href: entry.href, kind };
      const actions: ConversationAction[] = [mute];

      if (entry.kind === 'channel' && sections.length > 0) {
        const current = channelSectionMap[entry.id] ?? null;
        const moves: ConversationAction[] = sections
          .filter((section) => section.id !== current)
          .map((section) => ({
            key: `section:${section.id}`,
            label: section.name,
            icon: FolderInput,
            onSelect: () => moveChannelToSection(entry.id, section.id),
          }));
        if (moves.length > 0) {
          actions.push({
            key: 'move',
            label: st('weldchat.conversationList.moveToSection'),
            icon: FolderInput,
            children: moves,
          });
        }
        if (current) {
          actions.push({
            key: 'remove-section',
            label: st('sweep.weldchat.sidebar.removeFromSection'),
            icon: FolderMinus,
            onSelect: () => moveChannelToSection(entry.id, null),
          });
        }
      }

      actions.push(
        {
          key: 'settings',
          label: st('sweep.weldchat.sidebar.settings'),
          icon: Settings,
          onSelect: () =>
            setSettingsTarget({ groupKey: `channel:${entry.id}`, groupLabel: entry.name, channels: [entry.source] }),
        },
        entry.isArchived
          ? {
              key: 'unarchive',
              label: st('sweep.weldchat.sidebar.unarchive'),
              icon: ArchiveRestore,
              onSelect: () => unarchiveChannel(entry.id),
            }
          : {
              key: 'archive',
              label: st('sweep.weldchat.sidebar.archive'),
              icon: Archive,
              separatorBefore: true,
              onSelect: () => setPendingArchive(pending),
            },
        {
          key: 'delete',
          label: st('sweep.weldchat.sidebar.delete'),
          icon: Trash2,
          destructive: true,
          onSelect: () => setPendingDelete(pending),
        },
      );
      return actions;
    },
    [
      st,
      sections,
      channelSectionMap,
      muteChannel,
      moveChannelToSection,
      unarchiveChannel,
      unfollowRecordChat,
      setRecordChatArchived,
      openObjectPanel,
      pushRoute,
    ],
  );

  const value = React.useMemo<ConversationActionsValue>(
    () => ({
      sections,
      channelSectionMap,
      actionsFor,
      newChannel,
      newMessage: () => {
        setNewDmMode('message');
        setShowNewDm(true);
      },
      newGroup: () => {
        setNewDmMode('group');
        setShowNewDm(true);
      },
      newSection: () => setShowNewSection(true),
      renameSection: (section) => setRenaming(section),
      deleteSection: (section) => setPendingSectionDelete(section),
    }),
    [sections, channelSectionMap, actionsFor, newChannel],
  );

  return (
    <ConversationActionsContext.Provider value={value}>
      {children}
      <React.Suspense fallback={null}>
        {pendingDelete && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setPendingDelete(null);
            }}
            title={st(CONFIRM_KEYS.delete[pendingDelete.kind].title)}
            description={st(CONFIRM_KEYS.delete[pendingDelete.kind].description).replace('{name}', pendingDelete.name)}
            confirmLabel={st('sweep.weldchat.sidebar.delete')}
            cancelLabel={st('sweep.weldchat.sidebar.deleteCancel')}
            variant="destructive"
            loading={isDeleting}
            onConfirm={() => {
              // Closed on settle, not up front: a refused delete must not look done.
              const deleted = pendingDelete;
              deleteChannel(deleted.id, {
                // Leave the conversation when it is the one deleted, so its page
                // stops asking for a channel that is gone.
                onSuccess: () => {
                  if (isOpenConversation(pathname, deleted.href)) replaceRoute('/weldchat');
                },
                onSettled: () => setPendingDelete(null),
              });
            }}
          />
        )}
        {pendingArchive && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setPendingArchive(null);
            }}
            title={st(CONFIRM_KEYS.archive[pendingArchive.kind].title)}
            description={st(CONFIRM_KEYS.archive[pendingArchive.kind].description, { name: pendingArchive.name })}
            confirmLabel={st('sweep.weldchat.sidebar.archive')}
            cancelLabel={st('sweep.weldchat.sidebar.deleteCancel')}
            loading={isArchiving}
            onConfirm={() => archiveChannel(pendingArchive.id, { onSettled: () => setPendingArchive(null) })}
          />
        )}
        {pendingSectionDelete && (
          <ConfirmDialog
            open
            onOpenChange={(open) => {
              if (!open) setPendingSectionDelete(null);
            }}
            title={st('sweep.weldchat.sidebar.deleteSectionTitle')}
            description={st('sweep.weldchat.sidebar.deleteSectionDescription', { name: pendingSectionDelete.name })}
            confirmLabel={st('sweep.weldchat.sidebar.delete')}
            cancelLabel={st('sweep.weldchat.sidebar.deleteCancel')}
            variant="destructive"
            onConfirm={() => {
              deleteSection(pendingSectionDelete.id);
              setPendingSectionDelete(null);
            }}
          />
        )}
        {showNewChannel && <ChannelCreateDialog open={showNewChannel} onOpenChange={setShowNewChannel} />}
        {showNewDm && <DmCreateDialog open={showNewDm} onOpenChange={setShowNewDm} mode={newDmMode} />}
        {showNewSection && (
          <SectionCreateDialog open={showNewSection} onOpenChange={setShowNewSection} onCreateSection={createSection} />
        )}
        {renaming && (
          <SectionRenameDialog
            open
            onOpenChange={(open) => {
              if (!open) setRenaming(null);
            }}
            currentName={renaming.name}
            onRename={(name) => {
              renameSection(renaming.id, name);
              setRenaming(null);
            }}
          />
        )}
        {settingsTarget && (
          <GroupSettingsDialog
            open
            onOpenChange={(open) => {
              if (!open) setSettingsTarget(null);
            }}
            target={withLiveChannel(settingsTarget, [...(channelsData?.data ?? []), ...(dmsData?.data ?? [])])}
          />
        )}
      </React.Suspense>
    </ConversationActionsContext.Provider>
  );
}
