import { ChevronLeft, Hash, Lock, Phone } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { useWeldChatCall } from '@/contexts/weldchat-call-context';
import { useEntitySheet } from '@/components/entity-sheet/use-entity-sheet';
import { useObjectPanel } from '@/components/object-panel';
import { useUser } from '@/lib/auth';
import { MemberAvatar } from '@/components/member-avatar';
import { ActiveCallBanner } from './active-call-banner';
import { createGroupDmAvatarIcon } from './dm-avatar-icons';
import { RecordLogoTile } from './record-logo-tile';
import { weldchatKeys } from '@/hooks/queries/use-weldchat-queries';
import type { ChatChannelMember } from '@/hooks/queries/use-weldchat-queries';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { useRouter } from '@/lib/router';
import type { ChatCall } from '@weldsuite/db/schema/chat-calls';
import { ACTIVE_CALLS_KEY, withChannelCall, type ActiveCallEntry } from '../lib/active-calls';
import { groupDmName, type ChannelWithOthers } from '../lib/other-members';
import { getRecordChatTypeInfo } from '../lib/record-chat-types';
import { isFeatureAvailable } from '@/lib/edition';

function VideoCameraIcon({ className, strokeWidth = 1.5 }: Readonly<{ className?: string; strokeWidth?: number }>) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      fill="none"
      viewBox="0 0 24 24"
      strokeWidth={strokeWidth}
      stroke="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m15.75 10.5 4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25Z"
      />
    </svg>
  );
}

type DmPerson = Pick<ChatChannelMember, 'name' | 'email' | 'picture'> & { userId?: string | null };

/**
 * Who a DM is with: the other member, or yourself in a DM with yourself (the
 * server leaves the caller out of `otherMembers`, so that list is empty).
 */
function dmCounterpart(channel: ChannelWithOthers, self: DmPerson): DmPerson | undefined {
  const others = channel.otherMembers;
  if (!others) return undefined;
  return others[0] ?? self;
}

interface ChannelHeaderProps {
  channel: ChannelWithOthers;
  /** DM only: opens the other person's member panel. */
  onOpenMemberPanel?: () => void;
}


/**
 * Name of a record chat (a company's, a task's, …): the record type's icon and
 * the record's name instead of `#channel`. Opening the record and unfollowing
 * it are in the chat's menu in the conversation list.
 */
function RecordChatTitle({
  channel,
  className,
  onClick,
}: Readonly<{ channel: ChannelWithOthers; className: string; onClick: () => void }>) {
  const { t } = useI18n();
  const logo = getRecordChatTypeInfo(channel.entityType)?.icon;
  return (
    <button type="button" className={className} onClick={onClick} title={t.weldchat.channelHeader.showMembers}>
      {/* The tile of its row in the list, the size of a DM's avatar here. */}
      {logo ? (
        <RecordLogoTile logo={logo} className="size-6" logoClassName="h-3.5 w-3.5" />
      ) : (
        <Hash className="h-4 w-4 text-muted-foreground flex-shrink-0" />
      )}
      <span data-testid="chat-channel-name" className="text-[15px] font-semibold truncate">
        {channel.entityDisplayName || channel.name}
      </span>
    </button>
  );
}

/** A group DM: who is in it, as its row in the list shows it. Opens the panel with its people. */
function GroupDmTitle({
  channel,
  className,
  onClick,
}: Readonly<{ channel: ChannelWithOthers; className: string; onClick: () => void }>) {
  const { t } = useI18n();
  const others = channel.otherMembers;
  const GroupAvatar = useMemo(() => createGroupDmAvatarIcon(others ?? []), [others]);
  const name = groupDmName(channel, t.weldchat.channelHeader.showMembers);
  return (
    <button type="button" className={className} onClick={onClick} title={t.weldchat.channelHeader.showMembers}>
      <GroupAvatar />
      <span data-testid="chat-channel-name" className="font-semibold truncate">
        {name}
      </span>
    </button>
  );
}

export function ChannelHeader({ channel, onOpenMemberPanel }: Readonly<ChannelHeaderProps>) {
  const { t } = useI18n();
  const router = useRouter();
  const { startCall } = useWeldChatCall();
  const { isOpen: isEntitySheetOpen, close: closeEntitySheet } = useEntitySheet();
  const { getClient } = useAppApiClient();
  const { open: openObjectPanel } = useObjectPanel();
  const isGroupDm = channel.type === 'group' || (channel.type === 'dm' && (channel.otherMembers?.length ?? 0) > 1);
  const isDm = channel.type === 'dm' && !isGroupDm;
  const isRecordChat = channel.type === 'entity';
  const { user } = useUser();
  const self: DmPerson = {
    userId: user?.id,
    name: user?.fullName ?? undefined,
    email: user?.primaryEmailAddress?.emailAddress,
  };
  const dmOther = isDm ? dmCounterpart(channel, self) : null;

  // Clicking the name in the header opens the side panel: the person's member
  // panel in a DM, the global ChannelPanel (People / Bookmarks / Filters tabs)
  // everywhere else. There is no separate panel button.
  const openChannelPanel = () => {
    if (isEntitySheetOpen) closeEntitySheet();
    openObjectPanel({ type: 'channel', id: channel.id, initialTab: 'people' });
  };

  const callsAvailable = isFeatureAvailable('chat-calls');
  const { data: activeCallData } = useQuery({
    queryKey: weldchatKeys.activeCall(channel.id),
    queryFn: async () => {
      const client = await getClient();
      return client.get<{ data: ChatCall | null }>(`/chat-calls/active/${channel.id}`);
    },
    refetchInterval: 10000,
    enabled: callsAvailable,
  });
  const hasActiveCall = !!activeCallData?.data;

  // This check is the truth for this conversation: put it on the sidebar's
  // list too, which only hears of a call ending by push (see lib/active-calls).
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!activeCallData) return;
    queryClient.setQueryData<ActiveCallEntry[]>(ACTIVE_CALLS_KEY, (prev) =>
      prev ? withChannelCall(prev, channel.id, activeCallData.data ?? null) : prev,
    );
  }, [activeCallData, channel.id, queryClient]);
  const callButtonsDisabled = hasActiveCall;

  const openPanel = isDm ? onOpenMemberPanel : openChannelPanel;
  const nameButtonClass =
    'flex items-center gap-2 min-w-0 -mx-1.5 -my-1 px-1.5 py-1 rounded-md hover:bg-accent dark:hover:bg-accent/50 transition-colors cursor-pointer text-left';

  return (
    <>
      <div className="flex items-center justify-between px-4 py-2.5 border-b flex-shrink-0 max-md:gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {/* Only where the chat takes the place of the list (ConversationListFrame). */}
          <Button
            variant="ghost"
            size="icon"
            className="hidden @max-4xl/list-detail:inline-flex h-8 w-8 -ml-2 flex-shrink-0"
            data-testid="chat-back-to-list"
            onClick={() => router.push('/weldchat')}
            aria-label={t.weldchat.channelHeader.backToList}
            title={t.weldchat.channelHeader.backToList}
          >
            <ChevronLeft className="h-5 w-5" />
          </Button>
          {isDm && (
            <button
              type="button"
              className={nameButtonClass}
              onClick={openPanel}
              disabled={!openPanel}
              title={t.weldchat.channelHeader.showMemberDetails}
            >
              <MemberAvatar
                userId={dmOther?.userId}
                name={dmOther?.name}
                email={dmOther?.email}
                picture={dmOther?.picture}
                className="h-6 w-6 flex-shrink-0"
                fallbackClassName="text-[10px]"
              />
              <span data-testid="chat-channel-name" className="font-semibold truncate">
                {dmOther?.name || dmOther?.email || channel.name}
              </span>
            </button>
          )}
          {isGroupDm && <GroupDmTitle channel={channel} className={nameButtonClass} onClick={openChannelPanel} />}
          {isRecordChat && (
            <RecordChatTitle channel={channel} className={nameButtonClass} onClick={openChannelPanel} />
          )}
          {!isDm && !isGroupDm && !isRecordChat && (
            <button
              type="button"
              className={nameButtonClass}
              onClick={openPanel}
              title={t.weldchat.channelHeader.showMembers}
            >
              {channel.type === 'private' ? (
                <Lock className="h-4 w-4 text-muted-foreground flex-shrink-0" />
              ) : (
                <Hash className="h-4 w-4 text-muted-foreground flex-shrink-0" />
              )}
              <span data-testid="chat-channel-name" className="text-[15px] font-semibold truncate">{channel.name}</span>
            </button>
          )}
          {!isDm && !isGroupDm && !isRecordChat && channel.topic && (
            <span
              data-testid="chat-channel-topic"
              // The topic gives way first: the name is only cut when there is no topic left to cut.
              className="hidden md:block min-w-0 shrink-[999] truncate border-l pl-2 text-sm text-muted-foreground"
              title={channel.topic}
            >
              {channel.topic}
            </span>
          )}
        </div>
        <div className="flex items-center gap-0.5 md:gap-1 flex-shrink-0">
          {callsAvailable && channel.videoCallsEnabled !== false && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              data-testid="chat-call-video"
              onClick={() => startCall(channel.id, 'video')}
              disabled={callButtonsDisabled}
              title={hasActiveCall ? t.weldchat.channelHeader.callAlreadyActive : t.weldchat.channelHeader.videoCall}
            >
              <VideoCameraIcon className="!h-[21px] !w-[21px]" strokeWidth={1.8} />
            </Button>
          )}
          {callsAvailable && channel.voiceCallsEnabled !== false && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              data-testid="chat-call-voice"
              onClick={() => startCall(channel.id, 'voice')}
              disabled={callButtonsDisabled}
              title={hasActiveCall ? t.weldchat.channelHeader.callAlreadyActive : t.weldchat.channelHeader.voiceCall}
            >
              <Phone className="!h-[18px] !w-[18px]" />
            </Button>
          )}
        </div>
      </div>
      <ActiveCallBanner channelId={channel.id} />
    </>
  );
}

