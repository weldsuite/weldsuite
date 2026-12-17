/**
 * The call in its pop-out window (Document Picture-in-Picture): who is in the
 * call, as live video or their avatar, who is talking, and the call controls.
 * It is what the browser shows when the user switches away from the app during
 * a call, and what the "Pop out" button opens.
 *
 * Rendered by MinimizedCallWidget through a portal into the pop-out window's
 * document; the JavaScript still runs in the main window.
 */

import { useEffect, useRef, type ReactNode } from 'react';
import { Hand, Monitor, MicOff } from 'lucide-react';
import type { RTKParticipant, RTKSelf } from '@cloudflare/realtimekit';
import { ParticipantAvatar, getInitials, getPeerColorSeed, getPersonTheme, useIsSpeaking } from '@weldsuite/weldmeet-ui';
import { cn } from '@/lib/utils';
import type { MinimizedCallWidgetLabels } from './call-widget-labels';
import { CallWidgetControls, type CallWidgetControlsProps } from './call-widget-controls';
import type { PipLayout } from './pip-layout';

export type CallPeer = RTKParticipant | RTKSelf;

function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return h > 0 ? `${h}:${m}:${s}` : `${m}:${s}`;
}

/** One video track on a muted <video>; remote audio plays in the main window. */
function TrackVideo({ track, mirrored, contain }: Readonly<{ track: MediaStreamTrack; mirrored?: boolean; contain?: boolean }>) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = new MediaStream([track]);
    // autoPlay only starts the element's first stream; play() covers a new track.
    el.play().catch(() => { /* autoplay blocked / already playing */ });
    return () => { el.srcObject = null; };
  }, [track]);
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted
      className={cn(
        'absolute inset-0 h-full w-full',
        contain ? 'object-contain' : 'object-cover',
        mirrored && '-scale-x-100',
      )}
    />
  );
}

/** The name pill of a tile, as on the meeting's tiles, but truncating long names. */
function NameTag({ name, muted, icon, small }: Readonly<{ name: string; muted?: boolean; icon?: ReactNode; small?: boolean }>) {
  return (
    <div
      className={cn(
        'absolute z-10 flex items-center rounded-md bg-black/50 font-medium text-white backdrop-blur-sm',
        small
          ? 'bottom-1 left-1 max-w-[calc(100%-0.5rem)] gap-1 px-1.5 py-0.5 text-[11px]'
          : 'bottom-2 left-2 max-w-[calc(100%-1rem)] gap-1.5 px-2 py-0.5 text-xs',
      )}
    >
      {icon}
      {muted && <MicOff className={cn('shrink-0', small ? 'h-3 w-3' : 'h-3.5 w-3.5')} aria-hidden />}
      <span className="truncate">{name}</span>
    </div>
  );
}

interface PeerTileProps {
  t: MinimizedCallWidgetLabels;
  peer: CallPeer | null;
  isSelf: boolean;
  /** The local mic state (the call context's, which leads RTK's own flag). */
  selfMuted: boolean;
  handRaised: boolean;
  /** Camera to show for the local participant before the call has one (pre-warmed track). */
  fallbackTrack?: MediaStreamTrack | null;
  small?: boolean;
  className?: string;
}

/** A camera tile: live video, else the person's avatar on their colour, like the meeting's tiles. */
function PeerTile({ t, peer, isSelf, selfMuted, handRaised, fallbackTrack, small, className }: Readonly<PeerTileProps>) {
  const name = peer?.name || (isSelf ? t.you : t.participant);
  const track = (peer?.videoEnabled ? peer.videoTrack : null) ?? (isSelf ? fallbackTrack ?? null : null);
  const audioOn = isSelf ? !selfMuted : !!peer?.audioEnabled;
  const isSpeaking = useIsSpeaking(audioOn ? peer?.audioTrack : null);
  const theme = getPersonTheme(peer ? getPeerColorSeed(peer) : name);

  return (
    <div
      className={cn('relative h-full w-full overflow-hidden rounded-md bg-muted [container-type:size]', className)}
      style={track ? undefined : { backgroundColor: theme.tile }}
    >
      {track ? (
        <TrackVideo track={track} mirrored={isSelf} />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center">
          <ParticipantAvatar initials={getInitials(name)} color={theme.avatar} picture={peer?.picture} size="tile" />
        </div>
      )}
      {isSelf && handRaised && (
        <div className={cn('absolute z-10 rounded-md bg-yellow-500 text-white shadow-md', small ? 'top-1 left-1 p-0.5' : 'top-2 left-2 p-1')}>
          <Hand className={small ? 'h-3 w-3' : 'h-3.5 w-3.5'} aria-hidden />
        </div>
      )}
      <NameTag name={isSelf ? t.you : name} muted={!audioOn} small={small} />
      {isSpeaking && (
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-md ring-2 ring-inset ring-green-500" />
      )}
    </div>
  );
}

/** A small pill over the top of the stage (waiting, presenting, "+N"). */
function StageNote({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  return (
    <div className={cn('absolute top-3 z-20 max-w-[60%] truncate rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-medium text-white backdrop-blur-sm', className)}>
      {children}
    </div>
  );
}

interface StageProps {
  t: MinimizedCallWidgetLabels;
  layout: PipLayout<CallPeer>;
  selfMuted: boolean;
  handRaised: boolean;
  fallbackTrack: MediaStreamTrack | null;
}

function Stage({ t, layout, selfMuted, handRaised, fallbackTrack }: Readonly<StageProps>) {
  const tileProps = { t, selfMuted, handRaised, fallbackTrack };

  if (layout.kind === 'screen') {
    const track = layout.presenter.screenShareTracks?.video;
    const name = layout.presenter.name || t.participant;
    return (
      <div className="relative h-full w-full overflow-hidden rounded-md bg-black">
        {track && <TrackVideo track={track} contain />}
        <NameTag name={t.screenOf.replace('{name}', name)} icon={<Monitor className="h-3.5 w-3.5 shrink-0" aria-hidden />} />
      </div>
    );
  }

  if (layout.kind === 'solo') {
    return <PeerTile {...tileProps} peer={layout.self} isSelf />;
  }

  if (layout.kind === 'duo') {
    return (
      <div className="relative h-full w-full">
        <PeerTile {...tileProps} peer={layout.main} isSelf={false} />
        {/* Self-view in the corner, above the other person's video. */}
        <div className="absolute right-2 bottom-2 z-20 aspect-video w-[30%] min-w-[84px] overflow-hidden rounded-md shadow-lg ring-1 ring-black/30">
          <PeerTile {...tileProps} peer={layout.self} isSelf small />
        </div>
      </div>
    );
  }

  // Three tiles: the first one tall on the left (wide on top in a portrait
  // window), the other two beside it. Four tiles: two by two.
  const three = layout.tiles.length === 3;
  return (
    <div className="grid h-full w-full grid-cols-2 grid-rows-2 gap-1">
      {layout.tiles.map(({ peer, isSelf }, i) => (
        <PeerTile
          key={peer.id}
          {...tileProps}
          peer={peer}
          isSelf={isSelf}
          small
          className={cn(three && i === 0 && 'row-span-2 portrait:col-span-2 portrait:row-span-1')}
        />
      ))}
    </div>
  );
}

export interface PipCallWindowProps extends Omit<CallWidgetControlsProps, 'variant' | 't' | 'onCopyJoiningInfo'> {
  t: MinimizedCallWidgetLabels;
  title: string;
  duration: number;
  /** The call is still being set up (no participants yet). */
  connecting: boolean;
  layout: PipLayout<CallPeer>;
  /** Local camera before the call has its own track (pre-warmed while joining). */
  fallbackTrack: MediaStreamTrack | null;
}

/** The whole pop-out window: title bar, the call's tiles, the controls. */
export function PipCallWindow({
  t,
  title,
  duration,
  connecting,
  layout,
  fallbackTrack,
  ...controls
}: Readonly<PipCallWindowProps>) {
  const { isMuted, handRaised, isScreenSharing } = controls;

  let note: string | null = null;
  if (connecting) note = t.connecting;
  else if (layout.kind === 'solo') note = t.waitingForOthers;
  else if (isScreenSharing) note = t.youArePresenting;
  const hidden = layout.kind === 'grid' ? layout.hidden : 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-card text-card-foreground select-none">
      <div className="flex h-8 shrink-0 items-center gap-2 px-3 text-xs">
        <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
        <span className="shrink-0 tabular-nums text-muted-foreground">{formatDuration(duration)}</span>
      </div>

      <div className="relative min-h-0 flex-1 px-1.5">
        <Stage t={t} layout={layout} selfMuted={isMuted} handRaised={handRaised} fallbackTrack={fallbackTrack} />
        {note && <StageNote className="left-1/2 -translate-x-1/2">{note}</StageNote>}
        {hidden > 0 && (
          <StageNote className="right-3">
            {t.moreParticipants.replace('{count}', String(hidden))}
          </StageNote>
        )}
      </div>

      <CallWidgetControls t={t} variant="window" {...controls} />
    </div>
  );
}
