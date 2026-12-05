/**
 * Participant Context Menu — shared right-click / "more options" menu.
 *
 * Extracted from ParticipantTile so the exact same menu can be raised from the
 * meeting tiles AND the People panel rows. Pure presentational: it hangs from
 * an anchor point and places itself by its own measured size, all actions drive
 * the RTK participant/meeting handles.
 *
 * Local-playback controls (volume slider + "Mute for me") only render when the
 * caller wires `volume` / `localMuted` + their setters — i.e. where an actual
 * <audio> element exists (the tile). The People panel omits them.
 */

'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Maximize,
  Pin,
  MessageSquare,
  PhoneOff,
  UserX,
  UserCircle2,
} from 'lucide-react';
import { getInitials, getPeerColorSeed } from '../lib/person-theme';
import { PersonAvatar } from './person-avatar';
import { cn } from '@weldsuite/ui/lib/utils';
import { enableMicrophone } from '../lib/microphone';
import type { MeetingClient, MeetingPeer } from '../types';
import { formatMeetNumber, useMeetLabels, useMeetLocale } from '../providers/meet-labels-provider';

/** The point a participant menu hangs from, in viewport pixels. */
export interface ParticipantMenuAnchor {
  x: number;
  y: number;
  /** Hang from the top-right corner instead of the top-left: `x` is then the
   *  menu's right edge (the right edge of the button that opened it). */
  alignRight?: boolean;
  /** Where the menu's bottom edge goes when there is no room below and it
   *  opens upwards (the top of the button). Defaults to `y`. */
  flipY?: number;
}

/** Smallest gap kept between the menu and the edge of the viewport. */
const VIEWPORT_MARGIN = 8;

/**
 * Top-left corner for a menu of this size hanging from `anchor`: below the
 * anchor when it fits, above it otherwise, and never outside the viewport.
 */
export function placeParticipantMenu(
  anchor: ParticipantMenuAnchor,
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
): { left: number; top: number } {
  const left = anchor.alignRight ? anchor.x - width : anchor.x;
  const fitsBelow = anchor.y + height <= viewportHeight - VIEWPORT_MARGIN;
  const top = fitsBelow ? anchor.y : (anchor.flipY ?? anchor.y) - height;
  const clamp = (value: number, max: number) => Math.max(VIEWPORT_MARGIN, Math.min(value, max));
  return {
    left: clamp(left, viewportWidth - width - VIEWPORT_MARGIN),
    top: clamp(top, viewportHeight - height - VIEWPORT_MARGIN),
  };
}

export interface ParticipantContextMenuProps {
  participant: MeetingPeer;
  isSelf?: boolean;
  meeting?: MeetingClient | null;
  pinned?: boolean;
  /**
   * Whether the local viewer may control other participants (mute for everyone,
   * turn off video, remove from call). Host-only — defaults to false so guests
   * (e.g. the meeting portal, which passes isOrganizer=false) never see these.
   */
  canManageParticipants?: boolean;
  /**
   * Host app's "Remove from call" handler. When provided it is called instead of
   * the peer's own `kick()` (the platform uses it to also record the removal
   * server-side so a removed guest cannot rejoin). When omitted the menu keeps
   * calling `participant.kick?.()` (meeting portal / mobile).
   */
  onRemoveParticipant?: (participant: MeetingPeer) => void | Promise<void>;
  /** Where the menu hangs from. It keeps itself inside the viewport. */
  position: ParticipantMenuAnchor;
  onClose: () => void;
  onTogglePin?: (id: string) => void;
  onSendMessage?: (participant: MeetingPeer) => void;
  onClickDetails?: (participant: MeetingPeer) => void;
  /** Local-playback controls — when omitted the volume slider + "Mute for me"
   *  row are hidden (e.g. in the People panel, which has no audio element). */
  volume?: number;
  localMuted?: boolean;
  onVolumeChange?: (v: number) => void;
  onLocalMutedChange?: (muted: boolean) => void;
}

const MENU_ITEM_CLASS =
  'relative flex items-center gap-2 w-full text-sm px-2 py-1.5 rounded-sm cursor-default select-none outline-none hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground transition-colors';

const MENU_ITEM_SELECTOR = '[role="menuitem"]:not([disabled])';

export function ParticipantContextMenu({
  participant,
  isSelf,
  meeting,
  pinned,
  position,
  onClose,
  onTogglePin,
  onSendMessage,
  onClickDetails,
  volume,
  localMuted,
  onVolumeChange,
  onLocalMutedChange,
  canManageParticipants = false,
  onRemoveParticipant,
}: Readonly<ParticipantContextMenuProps>) {
  const meetLabels = useMeetLabels();
  const l = meetLabels.participantMenu;
  const locale = useMeetLocale();
  const name = participant?.name || meetLabels.common.participant;
  const showLocalPlayback =
    !isSelf && typeof volume === 'number' && !!onVolumeChange && !!onLocalMutedChange;
  const localMuteLabel = localMuted ? l.unmuteForMe : l.muteForMe;
  const menuRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);

  // The menu's height depends on who it is for (self, guest, host actions), so
  // it is measured rather than assumed: rendered once at the origin, sized,
  // then moved into place before the browser paints.
  const { x: anchorX, y: anchorY, alignRight, flipY } = position;
  const [placement, setPlacement] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const shell = shellRef.current;
      if (!shell) return;
      // `fixed` is normally relative to the viewport, but an ancestor can turn
      // itself into the reference box (a transform, or layout containment in
      // some browsers). Whatever the box is, its origin is where the shell
      // lands at left/top 0, so subtracting it keeps the anchor honest.
      shell.style.left = '0px';
      shell.style.top = '0px';
      const origin = shell.getBoundingClientRect();
      const target = placeParticipantMenu(
        { x: anchorX, y: anchorY, alignRight, flipY },
        shell.offsetWidth,
        shell.offsetHeight,
        window.innerWidth,
        window.innerHeight,
      );
      const next = { left: target.left - origin.left, top: target.top - origin.top };
      shell.style.left = `${next.left}px`;
      shell.style.top = `${next.top}px`;
      setPlacement((prev) => (prev?.left === next.left && prev.top === next.top ? prev : next));
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [anchorX, anchorY, alignRight, flipY]);

  // Keyboard: Escape closes (captured and stopped so it doesn't also exit
  // fullscreen / close a panel underneath), and focus lands on the first item
  // so arrow keys work straight away.
  // `onClose` is usually an inline arrow, so it is read through a ref: the
  // listener and the initial focus must not re-run on every parent render.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown, true);
    menuRef.current?.querySelector<HTMLElement>(MENU_ITEM_SELECTOR)?.focus();
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, []);

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR) ?? []);
    if (items.length === 0) return;
    e.preventDefault();
    const current = items.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
    else next = current <= 0 ? items.length - 1 : current - 1;
    items[next]?.focus();
  };

  return (
    <>
      <div
        aria-hidden="true"
        className="fixed inset-0 z-30"
        onClick={(e) => {
          // Stop the click bubbling to the tile beneath, which would otherwise
          // toggle its focus while the user is merely dismissing this menu.
          e.stopPropagation();
          onClose();
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      {/* The shell carries the position; the menu inside it carries the
          opening animation, so the scale-in never skews the measurement. */}
      <div
        ref={shellRef}
        className="fixed z-40"
        style={{ left: placement?.left ?? 0, top: placement?.top ?? 0, opacity: placement ? 1 : 0 }}
      >
      <div
        ref={menuRef}
        role="menu"
        tabIndex={-1}
        aria-label={name}
        className="bg-popover border border-border rounded-md shadow-md min-w-[200px] animate-in fade-in-0 zoom-in-95 duration-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          // A right-click inside the menu must not reach the tile underneath,
          // which would reopen the menu at the pointer.
          e.preventDefault();
          e.stopPropagation();
        }}
        onKeyDown={onMenuKeyDown}
      >
        {/* Header */}
        <div className="flex items-center gap-2 px-2 py-2.5">
          <PersonAvatar
            initials={getInitials(name).charAt(0)}
            picture={participant.picture}
            colorSeed={getPeerColorSeed(participant)}
            className="h-5 w-5"
            innerClassName="text-[9px]"
          />
          <span className="text-sm font-semibold truncate">{isSelf ? meetLabels.common.you : name}</span>
        </div>

        <div className="-mx-px h-px bg-border" />

        {/* Volume slider (remote only, local playback) */}
        {showLocalPlayback && (
          <>
            <div className="px-2 py-1.5">
              <div className="flex items-center gap-2 px-2 py-1 rounded-sm">
                <button
                  onClick={() => onLocalMutedChange!(!localMuted)}
                  aria-label={localMuteLabel}
                  className="flex-shrink-0 text-muted-foreground hover:text-foreground transition-colors -ml-[3px]"
                >
                  {localMuted || volume === 0 ? (
                    <VolumeX className="h-3.5 w-3.5 text-red-500" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={localMuted ? 0 : volume}
                  aria-label={l.volume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    onVolumeChange!(v);
                    if (v > 0 && localMuted) onLocalMutedChange!(false);
                    if (v === 0) onLocalMutedChange!(true);
                  }}
                  className="flex-1 h-1 accent-primary cursor-pointer"
                />
                <span className="text-[10px] text-muted-foreground tabular-nums w-7 text-right flex-shrink-0">
                  {formatMeetNumber(locale, localMuted ? 0 : (volume ?? 0) / 100, { style: 'percent' })}
                </span>
              </div>
            </div>
            <div className="-mx-px h-px bg-border" />
          </>
        )}

        {/* Actions */}
        <div className="p-1">
          {isSelf && (
            <>
              <button
                onClick={() => {
                  if (meeting?.self?.audioEnabled) void meeting.self.disableAudio();
                  else if (meeting?.self) void enableMicrophone(meeting.self);
                  onClose();
                }}
                role="menuitem"
                className={MENU_ITEM_CLASS}
              >
                {participant.audioEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4 text-red-500" />}
                {participant.audioEnabled ? l.mute : l.unmute}
              </button>
              <button
                onClick={() => {
                  if (meeting?.self?.videoEnabled) void meeting.self.disableVideo();
                  else void meeting?.self?.enableVideo();
                  onClose();
                }}
                role="menuitem"
                className={MENU_ITEM_CLASS}
              >
                {participant.videoEnabled ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4 text-red-500" />}
                {participant.videoEnabled ? l.turnOffCamera : l.turnOnCamera}
              </button>
            </>
          )}

          {showLocalPlayback && (
            <button
              onClick={() => {
                onLocalMutedChange!(!localMuted);
                onClose();
              }}
              role="menuitem"
              className={MENU_ITEM_CLASS}
            >
              {localMuted ? <VolumeX className="h-4 w-4 text-red-500" /> : <Volume2 className="h-4 w-4" />}
              {localMuteLabel}
            </button>
          )}

          <button
            onClick={() => {
              onTogglePin?.(participant.id);
              onClose();
              (!pinned ? participant.pin?.() : participant.unpin?.())?.catch((err: unknown) => console.warn('Pin failed:', err));
            }}
            role="menuitem"
            className={MENU_ITEM_CLASS}
          >
            <Pin className={cn('h-4 w-4', pinned && 'text-primary fill-primary')} />
            {pinned ? l.unpin : l.pin}
          </button>

          <button
            onClick={() => {
              onTogglePin?.(participant.id);
              onClose();
              participant.pin?.()?.catch((err: unknown) => console.warn('Spotlight failed:', err));
            }}
            role="menuitem"
            className={MENU_ITEM_CLASS}
          >
            <Maximize className="h-4 w-4" />
            {l.spotlight}
          </button>

          {!isSelf && onSendMessage && (
            <button
              onClick={() => {
                onSendMessage(participant);
                onClose();
              }}
              role="menuitem"
              className={MENU_ITEM_CLASS}
            >
              <MessageSquare className="h-4 w-4" />
              {l.sendMessage}
            </button>
          )}

          {onClickDetails && (
            <button
              onClick={() => {
                onClickDetails(participant);
                onClose();
              }}
              role="menuitem"
              className={MENU_ITEM_CLASS}
            >
              <UserCircle2 className="h-4 w-4" />
              {l.viewProfile}
            </button>
          )}
        </div>

        {/* Destructive actions — "Leave call" for yourself; host-only controls
            (mute for everyone / turn off video / remove) for others. The host
            controls are gated on `canManageParticipants` so guests (meeting
            portal) never see them. */}
        {(isSelf || canManageParticipants) && (
          <DestructiveActions
            participant={participant}
            isSelf={isSelf}
            meeting={meeting}
            onClose={onClose}
            onRemoveParticipant={onRemoveParticipant}
          />
        )}
      </div>
      </div>
    </>
  );
}

/** Runs a participant-level RTK action, logging (not throwing) on failure, then closes the menu. */
async function runAndClose(
  action: (() => Promise<unknown> | void | undefined) | undefined,
  failureMessage: string,
  onClose: () => void,
) {
  try {
    await action?.();
  } catch (err) {
    console.warn(failureMessage, err);
  }
  onClose();
}

const MENU_BUTTON_BASE =
  'relative flex items-center gap-2 w-full text-sm px-2 py-1.5 rounded-sm cursor-default select-none outline-none text-destructive hover:bg-destructive/10 hover:text-destructive transition-colors';

/** "Leave call" for yourself; host-only controls (mute / video off / remove) for others. */
function DestructiveActions({
  participant,
  isSelf,
  meeting,
  onClose,
  onRemoveParticipant,
}: Readonly<Pick<
  ParticipantContextMenuProps,
  'participant' | 'isSelf' | 'meeting' | 'onClose' | 'onRemoveParticipant'
>>) {
  const l = useMeetLabels().participantMenu;
  return (
    <>
      <div className="-mx-px h-px bg-border" />

      <div className="p-1">
        {isSelf ? (
          <button
            onClick={() => {
              void meeting?.leave?.();
              onClose();
            }}
            role="menuitem"
            className={MENU_BUTTON_BASE}
          >
            <PhoneOff className="h-4 w-4" />
            {l.leaveCall}
          </button>
        ) : (
          <>
            <button
              onClick={() => runAndClose(() => participant.disableAudio?.(), 'Mute for everyone failed:', onClose)}
              disabled={!participant.audioEnabled}
              role="menuitem"
              className={cn(MENU_BUTTON_BASE, !participant.audioEnabled && 'opacity-40 pointer-events-none')}
            >
              <MicOff className="h-4 w-4" />
              {l.muteForEveryone}
            </button>
            <button
              onClick={() => runAndClose(() => participant.disableVideo?.(), 'Disable video failed:', onClose)}
              disabled={!participant.videoEnabled}
              role="menuitem"
              className={cn(MENU_BUTTON_BASE, !participant.videoEnabled && 'opacity-40 pointer-events-none')}
            >
              <VideoOff className="h-4 w-4" />
              {l.turnOffVideo}
            </button>
            <button
              onClick={() =>
                runAndClose(
                  () => (onRemoveParticipant ? onRemoveParticipant(participant) : participant.kick?.()),
                  'Remove from call failed:',
                  onClose,
                )
              }
              role="menuitem"
              className={MENU_BUTTON_BASE}
            >
              <UserX className="h-4 w-4" />
              {l.removeFromCall}
            </button>
          </>
        )}
      </div>
    </>
  );
}
