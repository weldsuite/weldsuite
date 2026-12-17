/**
 * The call controls of the minimized call widget and of its pop-out window:
 * the same button style as the full call's CallControlsBar, hangup on the right.
 */

import { Mic, MicOff, VideoOff, Phone, MonitorUp, MoreVertical, Hand, Maximize, Copy } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@weldsuite/ui/components/dropdown-menu';
import { cn } from '@/lib/utils';
import type { MinimizedCallWidgetLabels } from './call-widget-labels';

const OFF_BUTTON_CLASS =
  'bg-red-100 hover:bg-red-200 text-red-500 dark:bg-red-500/20 dark:hover:bg-red-500/30 dark:text-red-400';
const NEUTRAL_BUTTON_CLASS = '[&]:hover:brightness-95 dark:[&]:hover:brightness-110';
const ROUND_BUTTON_CLASS = 'h-10 w-10 rounded-[12px] border-0 transition-all';

function MicControl({ t, isMuted, onToggle }: Readonly<{ t: MinimizedCallWidgetLabels; isMuted: boolean; onToggle: () => void }>) {
  return (
    <div className={cn('rounded-[12px]', !isMuted && 'ring-1 ring-border')}>
      <Button
        variant="secondary"
        size="icon"
        className={cn(ROUND_BUTTON_CLASS, isMuted ? OFF_BUTTON_CLASS : NEUTRAL_BUTTON_CLASS)}
        onClick={onToggle}
        title={isMuted ? t.turnOnMicrophone : t.turnOffMicrophone}
      >
        {isMuted ? <MicOff className="size-[17px]" /> : <Mic className="size-[17px]" />}
      </Button>
    </div>
  );
}

function CameraControl({ t, isVideoOff, onToggle }: Readonly<{ t: MinimizedCallWidgetLabels; isVideoOff: boolean; onToggle: () => void }>) {
  return (
    <div className={cn('relative rounded-[12px]', !isVideoOff && 'ring-1 ring-border')}>
      <Button
        variant="secondary"
        size="icon"
        className={cn(ROUND_BUTTON_CLASS, isVideoOff ? OFF_BUTTON_CLASS : NEUTRAL_BUTTON_CLASS)}
        onClick={onToggle}
        title={isVideoOff ? t.turnOnCamera : t.turnOffCamera}
      >
        {isVideoOff ? (
          <VideoOff className="size-[18px]" />
        ) : (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
            strokeWidth={1.5}
            stroke="currentColor"
            className="size-5"
            aria-hidden="true"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="m15.75 10.5 4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25Z"
            />
          </svg>
        )}
      </Button>
      {isVideoOff && (
        <span className="pointer-events-none absolute -top-0.5 -right-0.5 h-3 w-3 rounded-full bg-amber-400 ring-2 ring-card flex items-center justify-center">
          <span className="text-[8px] font-bold text-amber-900 leading-none">!</span>
        </span>
      )}
    </div>
  );
}

function ScreenShareControl({
  t,
  isScreenSharing,
  onToggle,
}: Readonly<{
  t: MinimizedCallWidgetLabels;
  isScreenSharing: boolean;
  onToggle: () => void;
}>) {
  return (
    <div className="rounded-[12px] ring-1 ring-border">
      <Button
        variant={isScreenSharing ? 'default' : 'secondary'}
        size="icon"
        className={cn(ROUND_BUTTON_CLASS, NEUTRAL_BUTTON_CLASS)}
        onClick={onToggle}
        title={isScreenSharing ? t.stopSharing : t.shareScreen}
      >
        <MonitorUp className="size-[17px]" />
      </Button>
    </div>
  );
}

/** Raise / lower hand as its own button (the pop-out window has no room for a menu). */
function HandControl({ t, handRaised, onToggle }: Readonly<{ t: MinimizedCallWidgetLabels; handRaised: boolean; onToggle: () => void }>) {
  return (
    <div className={cn('rounded-[12px]', !handRaised && 'ring-1 ring-border')}>
      <Button
        variant={handRaised ? 'default' : 'secondary'}
        size="icon"
        className={cn(ROUND_BUTTON_CLASS, NEUTRAL_BUTTON_CLASS)}
        onClick={onToggle}
        title={handRaised ? t.lowerHand : t.raiseHand}
        aria-pressed={handRaised}
      >
        <Hand className="size-[17px]" />
      </Button>
    </div>
  );
}

/** Back to the full call view. */
function OpenControl({ t, onOpen }: Readonly<{ t: MinimizedCallWidgetLabels; onOpen: () => void }>) {
  return (
    <div className="rounded-[12px] ring-1 ring-border">
      <Button
        variant="secondary"
        size="icon"
        className={cn(ROUND_BUTTON_CLASS, NEUTRAL_BUTTON_CLASS)}
        onClick={onOpen}
        title={t.open}
      >
        <Maximize className="size-[16px]" />
      </Button>
    </div>
  );
}

function MoreControl({
  t,
  handRaised,
  onToggleHandRaise,
  onExpand,
  onCopyJoiningInfo,
}: Readonly<{
  t: MinimizedCallWidgetLabels;
  handRaised: boolean;
  onToggleHandRaise: () => void;
  onExpand: () => void;
  onCopyJoiningInfo?: () => void;
}>) {
  return (
    <div className="rounded-[12px] ring-1 ring-border">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            className={cn(
              ROUND_BUTTON_CLASS,
              NEUTRAL_BUTTON_CLASS,
              'data-[state=open]:brightness-95 dark:data-[state=open]:brightness-110',
            )}
            title={t.moreOptions}
          >
            <MoreVertical className="size-[17px]" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" sideOffset={6} className="w-48 z-[10000]">
          <DropdownMenuItem onClick={onToggleHandRaise}>
            <Hand className={cn('h-4 w-4 mr-0.5', handRaised && 'text-primary')} />
            {handRaised ? t.lowerHand : t.raiseHand}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onExpand}>
            <Maximize className="h-4 w-4 mr-0.5" />
            {t.open}
          </DropdownMenuItem>
          {onCopyJoiningInfo && (
            <DropdownMenuItem onClick={onCopyJoiningInfo}>
              <Copy className="h-4 w-4 mr-0.5" />
              {t.copyJoiningInfo}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export interface CallWidgetControlsProps {
  t: MinimizedCallWidgetLabels;
  /**
   * `widget`: the in-page panel, extras in a "More" menu. `window`: the
   * pop-out window. A menu would open in the main browser window (its portal
   * targets that document), so hand raise and "Open" are buttons there.
   */
  variant: 'widget' | 'window';
  isMuted: boolean;
  isVideoOff: boolean;
  isScreenSharing: boolean;
  handRaised: boolean;
  onToggleMute: () => void;
  onToggleVideo: () => void;
  onScreenShare: () => void;
  onToggleHandRaise: () => void;
  onExpand: () => void;
  onCopyJoiningInfo?: () => void;
  onLeave: () => void;
}

/** Controls bar — same button style as the main CallControlsBar; hangup sits on the right. */
export function CallWidgetControls({
  t,
  variant,
  isMuted,
  isVideoOff,
  isScreenSharing,
  handRaised,
  onToggleMute,
  onToggleVideo,
  onScreenShare,
  onToggleHandRaise,
  onExpand,
  onCopyJoiningInfo,
  onLeave,
}: Readonly<CallWidgetControlsProps>) {
  return (
    <div className="flex shrink-0 items-center gap-2 px-3 pt-[9px] pb-2.5">
      <MicControl t={t} isMuted={isMuted} onToggle={onToggleMute} />
      <CameraControl t={t} isVideoOff={isVideoOff} onToggle={onToggleVideo} />
      {variant === 'window' ? (
        <>
          <HandControl t={t} handRaised={handRaised} onToggle={onToggleHandRaise} />
          <OpenControl t={t} onOpen={onExpand} />
        </>
      ) : (
        <>
          <ScreenShareControl t={t} isScreenSharing={isScreenSharing} onToggle={onScreenShare} />
          <MoreControl
            t={t}
            handRaised={handRaised}
            onToggleHandRaise={onToggleHandRaise}
            onExpand={onExpand}
            onCopyJoiningInfo={onCopyJoiningInfo}
          />
        </>
      )}

      {/* Hangup — same destructive pill + rotated phone icon as the
          maximized meeting's CallControlsBar leave button. It only ever
          leaves, for the host too: the meeting carries on for the others. */}
      <Button
        variant="destructive"
        size="icon"
        className="ml-auto h-10 w-[52px] rounded-[12px] transition-all [&]:hover:brightness-90"
        onClick={onLeave}
        title={t.leave}
        aria-label={t.leave}
      >
        <Phone className="!h-[18px] !w-[18px] rotate-[135deg] fill-current" />
      </Button>
    </div>
  );
}
