import { useState, useEffect, useCallback, type ReactNode } from 'react';
import { Search, Mic, MicOff, Video as VideoIcon, VideoOff, Check, Copy } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { cn } from '@weldsuite/ui/lib/utils';
import { getInitials, getPeerColorSeed } from '../lib/person-theme';
import { PersonAvatar } from './person-avatar';
import type { MeetingClient, MeetingPeer, WaitlistedPeer } from '../types';
import type { MeetLabels } from '../labels/meet-labels';
import { formatLabel } from '../tools/labels';
import { useMeetLabels } from '../providers/meet-labels-provider';

export interface PeoplePanelProps {
  meeting: MeetingClient | null;
  participants: MeetingPeer[];
  /** When true, the leftmost participant tile shows "(Host)" suffix. */
  selfIsHost?: boolean;
  /**
   * When provided, clicking a participant row opens the host app's
   * details sheet (CRM contact / team member). Hover state surfaces.
   */
  onClickDetails?: (participant: MeetingPeer) => void;
  /** Meeting join code — when set, shows the code chip + copy button at the top. */
  joinCode?: string;
  /** Public share URL copied when the chip's copy button is clicked. */
  shareUrl?: string;
  /** Slot — host app's "+" invite popover trigger, rendered next to the chip. */
  invitePopoverSlot?: ReactNode;
}

export function PeoplePanel({
  meeting,
  participants,
  selfIsHost = true,
  onClickDetails,
  joinCode,
  shareUrl,
  invitePopoverSlot,
}: Readonly<PeoplePanelProps>) {
  const [waitlisted, setWaitlisted] = useState<WaitlistedPeer[]>([]);
  const [codeCopied, setCodeCopied] = useState(false);
  const meetLabels = useMeetLabels();
  const l = meetLabels.peoplePanel;

  const handleCopyCode = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCodeCopied(true);
      setTimeout(() => setCodeCopied(false), 2000);
    } catch { /* ignore */ }
  };

  useEffect(() => {
    if (!meeting?.participants?.waitlisted) return;
    const update = () => {
      const list = meeting.participants.waitlisted.toArray?.() ?? [];
      setWaitlisted([...list]);
    };
    update();
    meeting.participants.waitlisted.on?.('participantJoined', update);
    meeting.participants.waitlisted.on?.('participantLeft', update);
    return () => {
      meeting.participants.waitlisted.off?.('participantJoined', update);
      meeting.participants.waitlisted.off?.('participantLeft', update);
    };
  }, [meeting]);

  const handleAdmit = useCallback((id: string) => {
    try { meeting?.participants?.acceptWaitingRoomRequest(id); } catch { /* ignore */ }
  }, [meeting]);

  const handleReject = useCallback(async (id: string) => {
    try { await meeting?.participants?.rejectWaitingRoomRequest(id); } catch { /* ignore */ }
  }, [meeting]);

  const handleAdmitAll = useCallback(async () => {
    const ids = waitlisted.map((p) => p.id);
    try { await meeting?.participants?.acceptAllWaitingRoomRequest(ids); } catch { /* ignore */ }
  }, [meeting, waitlisted]);

  return (
    <div className="py-4">
      {joinCode && (
        <div className="px-4 pb-4">
          <div className="flex items-center gap-[6px]">
            <div className="flex items-center gap-2 h-8 flex-1 rounded-md border bg-muted/50 pl-3 pr-1 pt-px">
              <span className="text-[13px] font-mono text-muted-foreground">{joinCode}</span>
              <button
                onClick={handleCopyCode}
                className="ml-auto shrink-0 p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                title={l.copyLink}
                aria-label={l.copyLink}
              >
                {codeCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
            </div>
            {invitePopoverSlot}
          </div>
        </div>
      )}
      <div className="px-4 pb-6">
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input placeholder={l.search} className="h-[37px] text-xs pl-8" />
        </div>
      </div>

      {waitlisted.length > 0 && (
        <>
          <div className="px-5 pb-1">
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest">
              {formatLabel(l.waitingCount, { count: waitlisted.length })}
            </p>
          </div>
          <div className="px-4">
            {waitlisted.map((p) => (
              <WaitlistedRow key={p.id} peer={p} onAdmit={handleAdmit} onReject={handleReject} />
            ))}
            {waitlisted.length > 1 && (
              <Button variant="secondary" size="sm" className="w-full mt-1" onClick={handleAdmitAll}>
                {formatLabel(meetLabels.common.admitAllCount, { count: waitlisted.length })}
              </Button>
            )}
          </div>
          <div className="px-5 pt-3 pb-5"><div className="h-px bg-border" /></div>
        </>
      )}

      <div className="px-5 pb-1">
        <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-widest">
          {formatLabel(l.inCallCount, { count: participants.length })}
        </p>
      </div>
      <div className="px-4">
        {participants.map((p, i) => (
          <ParticipantRow
            key={p.id}
            participant={p}
            isSelf={i === 0}
            selfIsHost={selfIsHost}
            onClickDetails={onClickDetails}
          />
        ))}
      </div>
    </div>
  );
}

function WaitlistedRow({
  peer,
  onAdmit,
  onReject,
}: Readonly<{
  peer: WaitlistedPeer;
  onAdmit: (id: string) => void;
  onReject: (id: string) => void;
}>) {
  const common = useMeetLabels().common;
  return (
    <div className="flex items-center gap-3 py-2">
      <PersonAvatar
        initials={getInitials(peer.name ?? '?')}
        picture={peer.picture}
        colorSeed={getPeerColorSeed(peer)}
        className="h-7 w-7"
        innerClassName="text-[10px]"
      />
      <span className="flex-1 text-[13px] font-medium truncate">{peer.name ?? common.guest}</span>
      <div className="flex items-center gap-1.5">
        <Button variant="outline" size="sm" className="text-muted-foreground" onClick={() => onReject(peer.id)}>
          {common.deny}
        </Button>
        <Button size="sm" onClick={() => onAdmit(peer.id)}>
          {common.admit}
        </Button>
      </div>
    </div>
  );
}

/** Mic / camera state badge shown on the right of a participant row. */
function MediaStateBadge({
  enabled,
  onIcon,
  offIcon,
}: Readonly<{
  enabled?: boolean;
  onIcon: ReactNode;
  offIcon: ReactNode;
}>) {
  return (
    <div className={cn('flex h-7 w-7 items-center justify-center rounded-[8px]', enabled ? 'bg-muted text-muted-foreground' : 'bg-red-500/10 text-red-400')}>
      {enabled ? onIcon : offIcon}
    </div>
  );
}

function participantDisplayName(participant: MeetingPeer, isSelf: boolean, common: MeetLabels['common']): string {
  if (isSelf) return common.you;
  return participant.name ?? common.participant;
}

function ParticipantRow({
  participant: p,
  isSelf,
  selfIsHost,
  onClickDetails,
}: Readonly<{
  participant: MeetingPeer;
  isSelf: boolean;
  selfIsHost: boolean;
  onClickDetails?: (participant: MeetingPeer) => void;
}>) {
  const meetLabels = useMeetLabels();
  const content = (
    <>
      <div className="relative">
        <PersonAvatar
          initials={getInitials(p.name ?? '?')}
          picture={p.picture}
          colorSeed={getPeerColorSeed(p)}
          className="h-7 w-7"
          innerClassName="text-[10px]"
        />
        {/* Presence = "is in the call". Mic / camera state has its own badges on
            the right, so muting (e.g. by the host) must not grey this out. */}
        <div
          className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-background bg-emerald-500"
          title={meetLabels.common.inCall}
        />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-[13px] font-medium leading-tight truncate">
          {participantDisplayName(p, isSelf, meetLabels.common)}
          {isSelf && selfIsHost && (
            <span className="text-muted-foreground font-normal"> {meetLabels.peoplePanel.hostSuffix}</span>
          )}
        </p>
      </div>
      <div className="flex items-center gap-1">
        <MediaStateBadge
          enabled={p.audioEnabled}
          onIcon={<Mic className="h-3.5 w-3.5" />}
          offIcon={<MicOff className="h-3.5 w-3.5" />}
        />
        <MediaStateBadge
          enabled={p.videoEnabled}
          onIcon={<VideoIcon className="h-3.5 w-3.5" />}
          offIcon={<VideoOff className="h-3.5 w-3.5" />}
        />
      </div>
    </>
  );
  if (onClickDetails) {
    return (
      <button
        type="button"
        className="flex w-[calc(100%+0.5rem)] items-center gap-3 py-2.5 px-1 -mx-1 rounded-md text-left cursor-pointer hover:bg-muted/50 transition-colors"
        onClick={() => onClickDetails(p)}
      >
        {content}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-3 py-2.5 px-1 -mx-1 rounded-md">
      {content}
    </div>
  );
}
