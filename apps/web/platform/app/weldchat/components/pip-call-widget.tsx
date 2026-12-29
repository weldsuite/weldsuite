import { useCallback, useMemo } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useWeldChatCall, useWeldChatCallOptional } from '@/contexts/weldchat-call-context';
import { useChannel, useChannelMembers } from '@/hooks/queries/use-weldchat-queries';
import { useUser } from '@/lib/auth';
import { usePathname } from '@/lib/router';
import { useI18n } from '@/lib/i18n/provider';
import { getTranslations } from '@/lib/i18n';
import { openConversationId } from '../lib/route-segments';
import { MinimizedCallWidget, type MinimizedCallWidgetLabels } from '@/components/call';

/**
 * Outer guard: render nothing when the WeldChatCall provider isn't reachable.
 *
 * This widget is lazy-loaded, so during HMR Vite can re-import it (and a fresh
 * copy of `weldchat-call-context`) while the still-mounted provider holds the
 * previous context instance — `useContext` would then return null and the
 * throwing `useWeldChatCall()` would crash the whole shell. Mirrors the
 * `useWeldChatCallOptional` / `usePresenceMaybe` pattern already used in the
 * context. In production (no HMR) the provider is always reachable, so the
 * inner widget renders exactly as before.
 */
export function PiPCallWidget() {
  const ctx = useWeldChatCallOptional();
  if (!ctx) return null;
  return <PiPCallWidgetInner />;
}

/**
 * The minimized chat call: the same <MinimizedCallWidget/> as a minimized
 * WeldMeet meeting (app/weldmeet/components/meeting-pip-widget.tsx), fed by
 * the WeldChat call context.
 */
function PiPCallWidgetInner() {
  const { t } = useI18n();
  const {
    status,
    channelId,
    duration,
    isMuted,
    isVideoOff,
    isScreenSharing,
    handRaised,
    isFullscreen,
    isPiP,
    meeting,
    toggleMute,
    toggleVideo,
    startScreenShare,
    stopScreenShare,
    toggleHandRaise,
    leaveCall,
    expandFromPiP,
  } = useWeldChatCall();
  const navigate = useNavigate();
  const { user } = useUser();
  const pathname = usePathname();
  const { data: channelData } = useChannel(channelId ?? '');
  const { data: membersData } = useChannelMembers(channelId ?? '');

  const channel = channelData?.data;
  const isDm = channel?.type === 'dm';
  const members = membersData?.data || [];
  const otherMember = isDm ? members.find((m) => m.userId !== user?.id) : null;

  const callLabel = isDm
    ? otherMember?.name || otherMember?.email || t.weldchat.pipCallWidget.call
    : channel?.name || t.weldchat.pipCallWidget.call;

  // Show when: connected, not fullscreen, and either explicitly minimized OR
  // navigated away from the call's conversation. Otherwise the inline room
  // view is on screen (and plays the call's audio itself).
  const isOnCallPage = !!channelId && openConversationId(pathname) === channelId;
  const shouldShow = status === 'connected' && !isFullscreen && (isPiP || !isOnCallPage);

  const labels = useMemo<MinimizedCallWidgetLabels>(() => {
    const meet = getTranslations('weldmeet').pipWidget;
    return {
      ...meet,
      open: t.weldchat.pipCallWidget.openCall,
      leave: t.weldchat.pipCallWidget.leaveCall,
    };
  }, [t]);

  // Back to the call's conversation, where the call shows inline (not
  // fullscreen) — like a minimized meeting returns to its room page.
  const handleExpand = useCallback(() => {
    expandFromPiP();
    if (!channelId || isOnCallPage) return;
    void navigate({ to: '/weldchat/$channelId', params: { channelId } });
  }, [expandFromPiP, channelId, isOnCallPage, navigate]);

  // Same as the room's hangup: leaves the call, which carries on for the others.
  const handleLeave = useCallback(() => {
    void leaveCall();
  }, [leaveCall]);

  return (
    <MinimizedCallWidget
      status={status}
      meeting={meeting}
      title={callLabel}
      appName="WeldChat"
      duration={duration}
      isMuted={isMuted}
      isVideoOff={isVideoOff}
      isScreenSharing={isScreenSharing}
      handRaised={handRaised}
      shouldShow={shouldShow}
      playsRemoteAudio={shouldShow}
      labels={labels}
      toggleMute={toggleMute}
      toggleVideo={toggleVideo}
      startScreenShare={startScreenShare}
      stopScreenShare={stopScreenShare}
      toggleHandRaise={toggleHandRaise}
      onLeave={handleLeave}
      onExpand={handleExpand}
      onPopOutClosed={expandFromPiP}
    />
  );
}
