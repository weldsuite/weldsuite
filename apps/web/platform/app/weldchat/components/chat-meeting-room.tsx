'use client';

/**
 * WeldChat meeting-room adapter.
 *
 * Feeds the WeldChat call context (`useWeldChatCall`) into the SAME shared
 * `MeetingRoomView` the WeldMeet experience uses, so an ad-hoc channel / DM
 * call renders the exact polished meeting room.
 *
 * This is the WeldChat analogue of `app/weldmeet/components/meeting-overlay.tsx`
 * (`MeetingRoomAdapter`). The two call contexts are twins — same Cloudflare
 * RealtimeKit client, same `ViewMode` union — so the mapping is almost 1:1.
 * Chat-call chrome is intentionally LEAN: channel chat tab only, no host
 * controls, recording, or share-link.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { useUser } from '@/lib/auth';
import { toast } from 'sonner';
import { useWeldChatCall } from '@/contexts/weldchat-call-context';
import { useChannel, useChannelMembers } from '@/hooks/queries/use-weldchat-queries';
import { BackgroundEffectsPanel } from '@/components/virtual-background-picker';
import {
  playOutgoingRingSound,
  playCallJoinSound,
  playCallLeaveSound,
  playScreenShareSound,
} from '@/lib/utils/notification-sound';
import type { RTKParticipant, RTKSelf } from '@cloudflare/realtimekit';
import {
  ConnectionIndicator,
  MeetingRoomView,
  useConnectionQuality,
  type MeetingPeer,
  type MeetingRoomViewProps,
} from '@weldsuite/weldmeet-ui';
import { useI18n } from '@/lib/i18n/provider';
import { noiseCancellationControl } from '@/lib/noise-suppression';
import { currentPeers, peerKey, waitingMembers } from '../lib/call-peers';
import { createPeerChimes } from '../lib/peer-chimes';
import { ChannelChatPanel } from './channel-chat-panel';

type RtkPerson = RTKParticipant | RTKSelf;

interface CallMember {
  userId?: string;
  name?: string;
  email?: string;
  picture?: string;
}

// ============================================================================
// Shared channel info — DM → other member; group → other members; title.
// Mirrors the logic previously inlined in the bespoke call header.
// ============================================================================

function useCallChannelInfo() {
  const { t } = useI18n();
  const { channelId, callType } = useWeldChatCall();
  const { user } = useUser();
  const { data: channelData } = useChannel(channelId ?? '');
  const { data: membersData } = useChannelMembers(channelId ?? '');

  const channel = channelData?.data as { type?: string; name?: string } | undefined;
  const otherMembers = useMemo<CallMember[]>(() => {
    const members = (membersData?.data || []) as CallMember[];
    return members.filter((m) => m.userId !== user?.id);
  }, [membersData, user?.id]);

  // A group DM is stored as a DM with more than one other person in it.
  const isGroup = channel?.type === 'group' || (channel?.type === 'dm' && otherMembers.length > 1);
  const isDm = channel?.type === 'dm' && !isGroup;
  const dmOther = isDm ? otherMembers[0] ?? null : null;

  const fallbackCallTitle = callType === 'video' ? t.weldchat.callRoom.videoCall : t.weldchat.callRoom.voiceCall;
  const title = isDm
    ? dmOther?.name || dmOther?.email || t.weldchat.callOverlay.directMessage
    : (isGroup && otherMembers.map((m) => m.name || m.email).filter(Boolean).join(', ')) || channel?.name || fallbackCallTitle;

  return { isDm, isGroup, isDmOrGroup: isDm || isGroup, dmOther, otherMembers, title };
}

type ChatPanelSlotProps = Parameters<NonNullable<MeetingRoomViewProps['chatPanelSlot']>>[0];

// Render function (not a component) invoked by MeetingRoomView's `chatPanelSlot`.
function renderChannelChatPanel(channelId: string, slotProps: ChatPanelSlotProps) {
  return (
    <ChannelChatPanel
      channelId={channelId}
      isOpen={slotProps.isOpen}
      onClose={slotProps.onClose}
      onOpen={slotProps.onOpen}
      notificationHost={slotProps.notificationHost}
      skipTransition={slotProps.skipTransition}
    />
  );
}

// ============================================================================
// Connected adapter — pulls live state and renders the shared MeetingRoomView.
//
// Discord-style outgoing call: the in-call layout is IDENTICAL whether or not
// the recipients have joined. Recipients who haven't picked up yet are injected
// as synthetic "ringing" participant tiles (avatar + pulsing halo) that the
// shared ParticipantTile renders via `participant.ringing`. Each placeholder is
// replaced by the recipient's real tile the moment they join.
// ============================================================================

function ChatMeetingRoomAdapter() {
  const {
    meeting,
    status,
    callId,
    channelId,
    isMuted,
    isVideoOff,
    isScreenSharing,
    duration,
    handRaised,
    handRaisedParticipants,
    isFullscreen,
    viewMode,
    toggleMute,
    toggleVideo,
    startScreenShare,
    stopScreenShare,
    toggleHandRaise,
    toggleFullscreen,
    minimizeToPiP,
    setViewMode,
    leaveCall,
    backgroundType,
    backgroundValue,
    isBackgroundLoading,
    applyBlur,
    applyImage,
    removeBackground,
    noiseCancellationAvailable,
    noiseCancellation,
    setNoiseCancellation,
    isCallInitiator,
    callMemberIds,
  } = useWeldChatCall();

  const { t } = useI18n();
  const { isDm, isDmOrGroup, otherMembers, title: meetingTitle } = useCallChannelInfo();

  const [participants, setParticipants] = useState<RtkPerson[]>([]);
  const [showEffects, setShowEffects] = useState(false);
  // Track whether any remote has joined. Once true the ringback stops.
  const [remoteEverJoined, setRemoteEverJoined] = useState(false);
  // After 30s of ringing with no pickup, drop the "calling" tiles and just
  // leave the local user alone in the room.
  const [ringingExpired, setRingingExpired] = useState(false);
  useEffect(() => {
    const id = setTimeout(() => setRingingExpired(true), 30_000);
    return () => clearTimeout(id);
  }, []);

  // RTK fires `screenShareUpdate` on `self` *before* its internal getter is
  // updated, so reading `meeting.self.screenShareTracks` inside the listener
  // picks up stale null tracks. Capture the values straight from the event
  // payload and merge them into the self snapshot below. (Same race + fix as
  // the WeldMeet adapter.)
  const [selfScreenShare, setSelfScreenShare] = useState<{
    enabled: boolean;
    videoTrack: MediaStreamTrack | null;
  }>({ enabled: false, videoTrack: null });

  // Peer ids of remote participants currently sharing their screen. Diffed on
  // each `screenShareUpdate` so the chime fires only on a genuine
  // not-sharing → sharing transition (robust against RTK's stale-getter race:
  // a momentarily stale read just delays the chime to the next event, it never
  // produces a false positive).
  const sharingPeersRef = useRef<Set<string>>(new Set());

  // The room shows while our own join is still going on, and the people
  // already in the call arrive then: no chime for them, only for later joins.
  const inRoomRef = useRef(status === 'connected');
  useEffect(() => {
    if (status === 'connected') inRoomRef.current = true;
  }, [status]);

  // Subscribe to RTK participant + media events; rebuild the [self, ...joined]
  // snapshot on every change so the shared view re-renders. Remote
  // join/leave/screen-share events also play a short audio cue so the user
  // hears what's happening without watching the grid.
  useEffect(() => {
    if (!meeting) return;

    // One entry per person: a rejoin's old session lingers in `joined` until
    // the server drops it (see currentPeers).
    const shownPeers = () =>
      currentPeers((meeting.participants?.joined?.toArray?.() ?? []) as RTKParticipant[], meeting.self);

    const updateParticipants = () => {
      setParticipants([meeting.self, ...shownPeers()]);
    };

    const sharingPeers = () =>
      new Set<string>(
        ((meeting.participants?.joined?.toArray?.() ?? []) as RTKParticipant[])
          .filter((p) => p?.screenShareEnabled && p?.screenShareTracks?.video)
          .map((p) => p.id),
      );

    const joinedKeys = () => shownPeers().map(peerKey).filter((key): key is string => !!key);

    // Our own earlier session, still in the room after we rejoined: nobody
    // joining or leaving.
    const selfKey = peerKey(meeting.self);
    const isOwnSession = (key: string | undefined) => !!key && key === selfKey;

    const onSelfScreenShareUpdate = (payload: {
      screenShareEnabled: boolean;
      screenShareTracks: { audio?: MediaStreamTrack; video?: MediaStreamTrack };
    }) => {
      setSelfScreenShare({
        enabled: payload.screenShareEnabled,
        videoTrack: payload.screenShareTracks?.video ?? null,
      });
      updateParticipants();
    };

    // Join / leave chimes. When the SDK reconnects it rebuilds
    // `participants.joined` from scratch (`participantsCleared`, then a
    // `participantJoined` for everyone still there), and someone else's
    // reconnect takes them out and back in: neither chimes.
    const chimes = createPeerChimes(joinedKeys(), {
      join: () => {
        if (inRoomRef.current) playCallJoinSound();
      },
      leave: playCallLeaveSound,
    });

    const onParticipantJoined = (p?: RTKParticipant) => {
      const key = peerKey(p);
      if (!isOwnSession(key)) chimes.joined(key);
      updateParticipants();
    };

    // RTK takes the peer out of `joined` before this fires. When the person is
    // still listed, this was the old session of a rejoin timing out: they
    // never left.
    const onParticipantLeft = (p?: RTKParticipant) => {
      const key = peerKey(p);
      const stillInCall = !!key && joinedKeys().includes(key);
      if (!isOwnSession(key) && !stillInCall) chimes.left(key);
      updateParticipants();
    };

    // The SDK re-adds every peer synchronously right after the clear, so by the
    // next microtask the list is whole again: resync the known set from it
    // (drops anyone who left while we were disconnected) and re-snapshot.
    const onParticipantsCleared = () => {
      queueMicrotask(() => {
        chimes.resync(joinedKeys());
        updateParticipants();
      });
    };

    // A remote participant toggled their screen share — chime only on start.
    const onRemoteScreenShareUpdate = () => {
      const nowSharing = sharingPeers();
      const started = [...nowSharing].some((id) => !sharingPeersRef.current.has(id));
      sharingPeersRef.current = nowSharing;
      if (started) playScreenShareSound();
      updateParticipants();
    };

    // Seed the sharing set so a share already in progress when we join an
    // active call doesn't fire a spurious chime on the first event.
    sharingPeersRef.current = sharingPeers();

    // Seed self screen-share from the live RTK getters. `selfScreenShare` is
    // otherwise only populated by the `screenShareUpdate` event — which does
    // NOT re-fire on remount. So when this adapter remounts mid-share (toggling
    // inline ↔ fullscreen / PiP, navigating away + back, switching channel or
    // layout) the new instance resets to "not sharing" and the self tile shows
    // nothing, even though RTK is still publishing the screen (remotes keep
    // seeing it). Reading the getter on mount restores the local self-share
    // tile. Safe here: outside the brief start-event window the getter is
    // settled, so the stale-getter race the event handler guards against does
    // not apply.
    setSelfScreenShare({
      enabled: !!meeting.self?.screenShareEnabled,
      videoTrack: (meeting.self?.screenShareTracks as any)?.video ?? null,
    });

    updateParticipants();
    meeting.participants?.joined?.on?.('participantJoined', onParticipantJoined);
    meeting.participants?.joined?.on?.('participantLeft', onParticipantLeft);
    meeting.participants?.joined?.on?.('participantsCleared', onParticipantsCleared);
    // Remote mic / camera changes. After a reconnect the SDK hands every peer
    // fresh audio/video tracks; without these the tiles kept the dead tracks
    // (blank video, silence) until the next call-timer tick re-rendered them.
    meeting.participants?.joined?.on?.('audioUpdate', updateParticipants);
    meeting.participants?.joined?.on?.('videoUpdate', updateParticipants);
    meeting.participants?.joined?.on?.('screenShareUpdate', onRemoteScreenShareUpdate);
    meeting.self?.on?.('audioUpdate', updateParticipants);
    meeting.self?.on?.('videoUpdate', updateParticipants);
    meeting.self?.on?.('screenShareUpdate', onSelfScreenShareUpdate);

    return () => {
      chimes.dispose();
      meeting.participants?.joined?.off?.('participantJoined', onParticipantJoined);
      meeting.participants?.joined?.off?.('participantLeft', onParticipantLeft);
      meeting.participants?.joined?.off?.('participantsCleared', onParticipantsCleared);
      meeting.participants?.joined?.off?.('audioUpdate', updateParticipants);
      meeting.participants?.joined?.off?.('videoUpdate', updateParticipants);
      meeting.participants?.joined?.off?.('screenShareUpdate', onRemoteScreenShareUpdate);
      meeting.self?.off?.('audioUpdate', updateParticipants);
      meeting.self?.off?.('videoUpdate', updateParticipants);
      meeting.self?.off?.('screenShareUpdate', onSelfScreenShareUpdate);
    };
  }, [meeting]);

  // Build a self snapshot whose screen-share fields use the event-payload
  // values (beating the RTK getter race). Plain object literal — never spread
  // the RTK class instance (its screenShare* fields are getter-only).
  //
  // IMPORTANT: source the live media fields from `participants[0]` (which IS
  // `meeting.self`, re-snapshotted into a fresh array by updateParticipants on
  // every audioUpdate/videoUpdate) and key the memo on `participants`. The RTK
  // `meeting.self` object reference is STABLE for the whole call, so memoising
  // only on `[meeting?.self, selfScreenShare]` froze videoEnabled/videoTrack at
  // their first value — toggling the camera fired videoUpdate but never
  // refreshed this shim, so the self tile kept showing the avatar ("camera does
  // nothing"). Depending on `participants` recomputes on each media change.
  const localShim = useMemo(() => {
    const s = participants[0] ?? meeting?.self;
    if (!s) return null;
    return {
      id: s.id,
      name: s.name,
      picture: s.picture,
      userId: s.userId,
      customParticipantId: s.customParticipantId,
      audioEnabled: s.audioEnabled,
      audioTrack: s.audioTrack,
      videoEnabled: s.videoEnabled,
      videoTrack: s.videoTrack,
      // Prefer the event-captured state (it beats RTK's start-event getter
      // race), but fall back to the live getter so an already-running share
      // still renders locally before the next event arrives (e.g. right after
      // a remount, before the seed-from-getter effect above has committed).
      screenShareEnabled: selfScreenShare.enabled || !!s.screenShareEnabled,
      screenShareTracks: {
        video: selfScreenShare.videoTrack ?? (s.screenShareTracks as any)?.video ?? null,
        audio: (s.screenShareTracks as any)?.audio ?? null,
      },
      pin: s.pin?.bind(s),
      unpin: s.unpin?.bind(s),
      disableAudio: s.disableAudio?.bind(s),
      disableVideo: s.disableVideo?.bind(s),
    };
  }, [participants, meeting?.self, selfScreenShare]);

  const participantsWithSelfScreenShare = useMemo(() => {
    if (participants.length === 0 || !localShim) return participants;
    const [, ...rest] = participants;
    return [localShim, ...rest];
  }, [localShim, participants]);

  // WeldChat's hand-raise set is keyed by user id (realtime events). The shared
  // view keys remote raised-hands by RTK peer id (`participant.id`). Remap so
  // remote raised hands light up the correct tiles. (Self uses `handRaised`.)
  const handRaisedByPeerId = useMemo(() => {
    const out = new Set<string>();
    for (const p of participants) {
      const key = p?.customParticipantId || p?.userId;
      if (key && handRaisedParticipants.has(key)) out.add(p.id);
    }
    return out;
  }, [participants, handRaisedParticipants]);

  // participants = [self, ...joined]; >1 means a remote has joined.
  const remoteJoined = participants.length > 1;
  useEffect(() => {
    if (remoteJoined) setRemoteEverJoined(true);
  }, [remoteJoined]);

  // Discord-style outgoing call: recipients who haven't picked up yet are shown
  // as synthetic "ringing" tiles in the SAME grid as a joined call. Replaced by
  // their real RTK tile the moment they join (matched by userId). DM/group only.
  // Whoever answers sees the caller as "connecting" until the caller's
  // connection is up, never as ringing (see waitingMembers).
  const ringingPlaceholders = useMemo((): MeetingPeer[] => {
    if (!isDmOrGroup || ringingExpired) return [];
    const inRoom = new Set(
      participants.slice(1).flatMap((p) => [p?.userId, p?.customParticipantId].filter(Boolean) as string[]),
    );
    return waitingMembers({ members: otherMembers, inRoom, isCallInitiator, inCall: callMemberIds }).map(
      ({ member: m, state }) => ({
        id: `calling:${m.userId}`,
        userId: m.userId,
        name: m.name || m.email,
        picture: m.picture,
        audioEnabled: false,
        videoEnabled: false,
        screenShareEnabled: false,
        ringing: true,
        ringingLabel: state === 'ringing' ? t.weldchat.calling.ringing : t.weldchat.calling.connecting,
      }),
    );
  }, [isDmOrGroup, ringingExpired, participants, otherMembers, isCallInitiator, callMemberIds, t]);

  const allParticipants = useMemo(
    (): MeetingPeer[] => [...(participantsWithSelfScreenShare as MeetingPeer[]), ...ringingPlaceholders],
    [participantsWithSelfScreenShare, ringingPlaceholders],
  );

  // The caller hears a soft ringback while waiting for the first pickup.
  useEffect(() => {
    if (!isCallInitiator || remoteEverJoined || ringingPlaceholders.length === 0) return;
    playOutgoingRingSound();
    const iv = setInterval(() => playOutgoingRingSound(), 3000);
    return () => clearInterval(iv);
  }, [isCallInitiator, remoteEverJoined, ringingPlaceholders.length]);

  // Auto-end the call after 3 continuous minutes alone (nobody joined, or
  // everyone left). The timer restarts whenever the alone/occupied state flips.
  // The toast message is read from a ref so a locale change can't reset the timer.
  const autoEndedMsgRef = useRef('');
  autoEndedMsgRef.current = t.weldchat.calling.autoEnded;
  const isAlone = participants.length <= 1;
  useEffect(() => {
    if (!isAlone) return;
    const id = setTimeout(() => {
      leaveCall();
      toast(autoEndedMsgRef.current);
    }, 3 * 60_000);
    return () => clearTimeout(id);
  }, [isAlone, leaveCall]);

  // Signal bars in the header for your own connection, and a warning on the
  // tile of anyone whose stream reaches you poorly: a lagging voice gets a
  // visible reason, and you can tell whose side it is on.
  const connection = useConnectionQuality(meeting);
  const poorConnectionPeers = useMemo(
    () => ({ peerIds: connection.poorPeerIds, label: t.weldchat.calling.connection.peerPoor }),
    [connection.poorPeerIds, t],
  );

  const backgroundEffectsSlot = (
    <BackgroundEffectsPanel
      backgroundType={backgroundType}
      backgroundValue={backgroundValue}
      isLoading={isBackgroundLoading}
      isOpen={showEffects}
      localParticipant={meeting?.self}
      onApplyBlur={applyBlur}
      onApplyImage={applyImage}
      onRemove={removeBackground}
      onClose={() => setShowEffects(false)}
    />
  );

  return (
    <MeetingRoomView
      meetingId={callId ?? ''}
      meetingTitle={meetingTitle}
      meeting={meeting}
      participants={allParticipants}
      isMuted={isMuted}
      isVideoOff={isVideoOff}
      isScreenSharing={isScreenSharing}
      handRaised={handRaised}
      handRaisedParticipants={handRaisedByPeerId}
      duration={duration}
      isOrganizer={false}
      viewMode={viewMode}
      isFullscreen={isFullscreen}
      toggleMute={toggleMute}
      toggleVideo={toggleVideo}
      startScreenShare={startScreenShare}
      stopScreenShare={stopScreenShare}
      toggleHandRaise={toggleHandRaise}
      setViewMode={setViewMode}
      onLeave={leaveCall}
      onToggleFullscreen={toggleFullscreen}
      onPictureInPicture={minimizeToPiP}
      // A visible Minimize in the header (the ⋮ menu's "Picture in picture" does the same):
      // the conversation comes back and the call carries on in the minimized widget, as a
      // minimized WeldMeet meeting does. Only once connected, which is when that widget shows.
      onMinimize={status === 'connected' ? minimizeToPiP : undefined}
      headerLabels={{ minimize: t.weldchat.calling.minimize }}
      // People, Chat and Minimize as quiet icon buttons, not bordered text buttons.
      iconHeaderButtons
      onToggleEffects={() => setShowEffects((v) => !v)}
      effectsOpen={showEffects}
      noiseCancellation={noiseCancellationControl(
        noiseCancellationAvailable,
        noiseCancellation,
        setNoiseCancellation,
        t.weldchat.calling.noiseCancellation,
      )}
      backgroundEffectsSlot={backgroundEffectsSlot}
      headerStatusSlot={<ConnectionIndicator quality={connection} labels={t.weldchat.calling.connection} />}
      poorConnectionPeers={poorConnectionPeers}
      // In-call chat tab — shows the CURRENT channel's chat (the call always
      // belongs to a channel/DM). Rendered via the shared chat panel, wired to
      // the WeldChat channel data layer in ChannelChatPanel.
      chatPanelSlot={
        channelId
          ? (slotProps) => renderChannelChatPanel(channelId, slotProps)
          : undefined
      }
      // Lean chat-call chrome otherwise: people panel + channel chat only. No
      // info / host / tools / recording / share-link — none apply to ad-hoc calls.
      showInfoButton={false}
      // A 1:1 DM call only ever has you and the person you called: no People panel.
      showPeopleButton={!isDm}
      showHostControlsButton={false}
      showToolsButton={false}
      showControlBarRecording={false}
    />
  );
}

// ============================================================================
// Public export — consumed by call-overlay.tsx
// ============================================================================

/**
 * The connected meeting room (self-wraps fixed inset-0 when isFullscreen).
 * Chat calls join straight in — there is no pre-join preview step.
 */
export function ChatMeetingRoomView() {
  return <ChatMeetingRoomAdapter />;
}
