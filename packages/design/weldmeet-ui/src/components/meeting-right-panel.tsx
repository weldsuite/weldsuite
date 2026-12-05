import { type ReactNode, useState } from 'react';
import { Check, ChevronLeft, Copy, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Separator } from '@weldsuite/ui/components/separator';
import { cn } from '@weldsuite/ui/lib/utils';
import { PeoplePanel } from './people-panel';
import { MeetingToolsPanel, toolTitle } from './meeting-tools-panel';
import { useIsMobile } from '../hooks/use-is-mobile';
import { formatDuration } from '../lib/format-duration';
import type { RecordingLabels, RecordingState, MeetingClient, MeetingPeer } from '../types';
import type { MeetingToolsController } from '../tools/use-meeting-tools-controller';
import { formatLabel } from '../tools/labels';
import { pluralLabel, useMeetLabels, useMeetLocale } from '../providers/meet-labels-provider';

/** The scheduled start in the viewer's locale, laid out by `template` (`{weekday}`, `{date}`, `{time}`). */
function formatMeetingDate(iso: string, locale: string, template: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const weekday = date.toLocaleDateString(locale, { weekday: 'long' });
  const monthDay = date.toLocaleDateString(locale, { month: 'long', day: 'numeric' });
  const time = date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  return formatLabel(template, { weekday, date: monthDay, time });
}

function formatMeetingId(code: string): string {
  // If the code is purely digits, group it 3-by-3 (Teams style: "327 141 953 603 466").
  // Otherwise show as-is (e.g. our short alphanumeric join codes).
  if (/^\d+$/.test(code)) {
    return code.replaceAll(/(\d{3})(?=\d)/g, '$1 ');
  }
  return code;
}

export type RightPanelKind = 'info' | 'people' | 'settings' | 'tools' | null;

export interface MeetingRightPanelProps {
  panel: RightPanelKind;
  onClose: () => void;
  meetingTitle: string;
  joinCode?: string;
  shareUrl?: string;
  description?: string;
  scheduledStart?: string | null;
  /** Whole seconds the call has been running. Shown in Meeting details. Omit to hide. */
  duration?: number;
  /** Heading of the call timer. The provider's `header.duration` when omitted. */
  durationLabel?: string;
  participants: MeetingPeer[];
  meeting: MeetingClient | null;

  /** Optional slot — replaces built-in PeoplePanel. */
  peoplePanelSlot?: ReactNode;
  /** Optional slot — replaces built-in HostControlsPanel. */
  hostControlsSlot?: ReactNode;
  /** Forwarded to the built-in PeoplePanel — opens host app's details sheet. */
  onClickParticipantDetails?: (participant: MeetingPeer) => void;

  /** Forwarded to MeetingToolsPanel. */
  isRecording?: boolean;
  recordingState?: RecordingState;
  startRecording?: () => void;
  stopRecording?: () => void;
  recordingAvailable?: boolean;
  /** Forwarded to MeetingToolsPanel: off where this deployment records nothing. */
  showRecord?: boolean;
  recordingStartElapsedSeconds?: number;
  recordingLabels?: RecordingLabels;
  /** Forwarded to MeetingToolsPanel: the live tools of this meeting. */
  tools?: MeetingToolsController | null;
}

export function MeetingRightPanel({
  panel,
  onClose,
  meetingTitle,
  joinCode,
  shareUrl,
  description,
  scheduledStart,
  duration,
  durationLabel,
  participants,
  meeting,
  peoplePanelSlot,
  hostControlsSlot,
  onClickParticipantDetails,
  isRecording,
  recordingState,
  startRecording,
  stopRecording,
  recordingAvailable,
  showRecord,
  recordingStartElapsedSeconds,
  recordingLabels,
  tools,
}: Readonly<MeetingRightPanelProps>) {
  const l = useMeetLabels().rightPanel;
  const isOpen = panel !== null;

  if (!isOpen) return null;

  const title = l.titles[panel];
  // An open tool takes over the header: its name, and a way back to the list.
  const openTool = panel === 'tools' && tools ? tools.activeTool : null;

  return (
    <MeetingSidePanel
      onClose={onClose}
      header={
        openTool && tools ? (
          <div className="flex min-w-0 items-center gap-1.5 -ml-1.5">
            <button
              type="button"
              onClick={() => tools.setActiveTool(null)}
              aria-label={tools.labels.back}
              title={tools.labels.back}
              className="p-1.5 max-md:p-2.5 rounded-md hover:bg-muted transition-colors"
            >
              <ChevronLeft className="h-4 w-4 text-muted-foreground" />
            </button>
            <span className="truncate text-sm font-semibold">{toolTitle(openTool, tools.labels)}</span>
          </div>
        ) : (
          <span className="text-sm font-semibold">{title}</span>
        )
      }
    >
      {panel === 'info' && (
        <MeetingInfoPanel
          meetingTitle={meetingTitle}
          joinCode={joinCode}
          shareUrl={shareUrl}
          description={description}
          scheduledStart={scheduledStart}
          duration={duration}
          durationLabel={durationLabel}
          participantsCount={participants.length}
        />
      )}

      {panel === 'people' && (
        peoplePanelSlot ?? <PeoplePanel meeting={meeting} participants={participants} onClickDetails={onClickParticipantDetails} />
      )}

      {panel === 'settings' && (
        hostControlsSlot ?? (
          <div className="p-5 text-sm text-muted-foreground">
            {l.hostControlsUnavailable}
          </div>
        )
      )}

      {panel === 'tools' && (
        <MeetingToolsPanel
          isRecording={isRecording}
          recordingState={recordingState}
          startRecording={startRecording}
          stopRecording={stopRecording}
          recordingAvailable={recordingAvailable}
          showRecord={showRecord}
          recordingStartElapsedSeconds={recordingStartElapsedSeconds}
          recordingLabels={recordingLabels}
          tools={tools}
          showToolHeader={false}
        />
      )}
    </MeetingSidePanel>
  );
}

/**
 * The dock a meeting panel opens in: 400px on the right on desktop, a sheet
 * over the whole call view on phones, with a 53px header row and a close
 * button. Other call screens (WeldCall) open their own panels in it.
 */
export function MeetingSidePanel({
  header,
  onClose,
  children,
}: Readonly<{ header: ReactNode; onClose: () => void; children: ReactNode }>) {
  const closeLabel = useMeetLabels().rightPanel.close;
  const isMobile = useIsMobile();

  return (
    <div
      className={cn(
        'flex flex-col min-h-0 overflow-hidden',
        // Mobile: a sheet over the whole meeting view (absolute, so it stays
        // below any app chrome above the room). Desktop: 400px right dock.
        isMobile
          ? 'absolute inset-0 z-40 bg-background'
          : 'flex-shrink-0 border-l border-gray-200 dark:border-border',
      )}
      style={isMobile ? undefined : { width: 400 }}
    >
      <div
        className={cn(
          'flex flex-col min-h-0 h-full',
          isMobile ? 'w-full' : 'w-[399px] flex-shrink-0',
        )}
      >
        <div className="px-4 border-b flex-shrink-0 h-[53px] flex items-center justify-between">
          {header}
          <button
            onClick={onClose}
            aria-label={closeLabel}
            className="p-1 max-md:p-2.5 max-md:-mr-1.5 rounded-md hover:bg-muted transition-colors"
          >
            <X className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

interface MeetingInfoPanelProps {
  meetingTitle: string;
  joinCode?: string;
  shareUrl?: string;
  description?: string;
  scheduledStart?: string | null;
  duration?: number;
  durationLabel?: string;
  participantsCount: number;
}

function MeetingInfoPanel({
  meetingTitle,
  joinCode,
  shareUrl,
  description,
  scheduledStart,
  duration,
  durationLabel,
  participantsCount,
}: Readonly<MeetingInfoPanelProps>) {
  const [copied, setCopied] = useState(false);
  const meetLabels = useMeetLabels();
  const l = meetLabels.rightPanel;
  const locale = useMeetLocale();

  const formattedDate = scheduledStart ? formatMeetingDate(scheduledStart, locale, l.scheduledAt) : null;
  const formattedId = joinCode ? formatMeetingId(joinCode) : null;
  const hasDuration = typeof duration === 'number';

  const joinInfoText = [
    l.joinInfoTitle,
    shareUrl ? `${l.join} ${shareUrl}` : null,
    formattedId ? `${l.meetingId} ${formattedId}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const handleCopy = async () => {
    if (!joinInfoText) return;
    try {
      await navigator.clipboard.writeText(joinInfoText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="p-5 space-y-5">
      <div className="space-y-1">
        <h3 className="text-base font-semibold leading-snug">{meetingTitle}</h3>
        {formattedDate && (
          <p className="text-sm text-muted-foreground">{formattedDate}</p>
        )}
      </div>

      {joinInfoText && (
        <Button
          variant="outline"
          size="sm"
          className="w-full justify-center"
          onClick={handleCopy}
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5" />
              {meetLabels.common.copied}
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              {l.copyJoinInfo}
            </>
          )}
        </Button>
      )}

      {joinInfoText && <Separator />}

      {joinInfoText && (
        <div className="space-y-2 text-sm leading-relaxed">
          <p className="font-semibold">{l.joinInfoTitle}</p>
          {shareUrl && (
            <p className="break-all">
              <span className="text-muted-foreground">{l.join} </span>
              <a
                href={shareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline"
              >
                {shareUrl}
              </a>
            </p>
          )}
          {formattedId && (
            <p>
              <span className="text-muted-foreground">{l.meetingId} </span>
              <span className="font-mono">{formattedId}</span>
            </p>
          )}
        </div>
      )}

      {(description || hasDuration || participantsCount > 0) && <Separator />}

      {description && (
        <div className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {l.description}
          </span>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
      )}

      {hasDuration && (
        <div className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {durationLabel ?? meetLabels.header.duration}
          </span>
          <p className="text-sm font-mono tabular-nums">{formatDuration(duration)}</p>
        </div>
      )}

      {participantsCount > 0 && (
        <div className="space-y-1">
          <span className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            {l.participants}
          </span>
          <p className="text-sm">{pluralLabel(locale, participantsCount, l.inThisCall)}</p>
        </div>
      )}
    </div>
  );
}
