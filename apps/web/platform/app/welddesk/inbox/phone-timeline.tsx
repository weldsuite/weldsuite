import { useState } from 'react';
import {
  Bot,
  Hash,
  Mic,
  PhoneForwarded,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Sparkles,
  Voicemail,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { useMintVoipCallRecordingLink } from '@/hooks/queries/use-voip-calls-queries';
import { getTranslations } from '@/lib/i18n';
import { formatLocalized } from '@/lib/i18n/date-locale';
import type { DeskMessage } from '@/hooks/queries/use-desk-queries';

/**
 * Phone events the call-api server writes into a conversation as system
 * messages (`metadata.event`), each with an icon. They read as centered
 * timeline lines, not as chat bubbles from an agent. The voice agent's
 * transcript turns (`ai_transcript`) are left as the bubbles they are.
 */
const PHONE_EVENT_ICONS: Record<string, LucideIcon> = {
  ai_answered: Bot,
  ai_handed_over: PhoneForwarded,
  call_answered: PhoneIncoming,
  call_missed: PhoneMissed,
  call_outbound: PhoneOutgoing,
  call_ended: PhoneOff,
  menu_choice: Hash,
  menu_no_choice: Hash,
  recording_saved: Mic,
};

/** Whether a message is a phone event shown as a timeline line (or a voicemail, or the summary of a call). */
export function isPhoneTimelineMessage(message: DeskMessage): boolean {
  if (message.authorType !== 'system') return false;
  const event = message.metadata?.event;
  return event === 'voicemail' || event === 'ai_summary' || (typeof event === 'string' && event in PHONE_EVENT_ICONS);
}

/** The recording link when it is a web address (it ends up in an audio element). */
export function safeRecordingUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;
}

function durationSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

/**
 * A voicemail on a carrier number (DIDWW) has no public link: the recording
 * sits in WeldSuite's own storage under the call. Asking to play mints an
 * hour-long link (`POST /api/calls/:id/recording/access`), and only then does
 * the player load, so listing a conversation fetches no audio.
 */
function StoredVoicemailPlayer({ callId }: Readonly<{ callId: string }>) {
  const t = getTranslations('helpdesk').phone.timeline;
  const mint = useMintVoipCallRecordingLink();
  const [state, setState] = useState<{ status: 'idle' | 'loading' | 'failed' } | { status: 'ready'; url: string }>({
    status: 'idle',
  });

  if (state.status === 'ready') {
    return (
      <audio
        controls
        autoPlay
        src={state.url}
        className="h-9 w-full"
        data-testid="desk-inbox-voicemail-audio"
        onError={() => setState({ status: 'failed' })}
      />
    );
  }
  const load = async () => {
    setState({ status: 'loading' });
    try {
      const link = await mint(callId);
      const url = safeRecordingUrl(link.url);
      setState(url ? { status: 'ready', url } : { status: 'failed' });
    } catch {
      setState({ status: 'failed' });
    }
  };
  return (
    <div className="space-y-1">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={state.status === 'loading'}
        onClick={load}
        data-testid="desk-inbox-voicemail-play"
      >
        <Voicemail className="h-3.5 w-3.5" />
        {state.status === 'loading' ? t.voicemailLoading : t.voicemailPlay}
      </Button>
      {state.status === 'failed' && (
        <p role="alert" className="text-xs text-muted-foreground">
          {t.voicemailUnavailable}
        </p>
      )}
    </div>
  );
}

/** A voicemail with a link plays at once; one stored with the call mints its link on Play. */
function VoicemailPlayer({
  url,
  callId,
  unavailable,
}: Readonly<{ url: string | null; callId: string | null; unavailable: string }>) {
  if (url) {
    return <audio controls preload="none" src={url} className="h-9 w-full" data-testid="desk-inbox-voicemail-audio" />;
  }
  if (callId) return <StoredVoicemailPlayer callId={callId} />;
  return <p className="text-xs text-muted-foreground">{unavailable}</p>;
}

export function PhoneTimelineRow({ message }: Readonly<{ message: DeskMessage }>) {
  const t = getTranslations('helpdesk').phone.timeline;
  const time = formatLocalized(new Date(message.createdAt), 'p');
  const event = String(message.metadata?.event ?? '');

  if (event === 'voicemail') {
    const url = safeRecordingUrl(message.metadata?.recordingUrl);
    const seconds = durationSeconds(message.metadata?.duration);
    const callId = typeof message.metadata?.callId === 'string' ? message.metadata.callId : null;
    return (
      <div className="mx-auto my-2 w-full max-w-sm px-4" data-testid="desk-inbox-voicemail">
        <div className="rounded-lg border bg-muted/40 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Voicemail className="h-3.5 w-3.5" />
            {t.voicemail}
            {seconds !== null && (
              <span className="font-normal text-muted-foreground" data-testid="desk-inbox-voicemail-length">
                · {t.voicemailLength.replace('{seconds}', String(seconds))}
              </span>
            )}
            <span className="ml-auto font-normal text-muted-foreground">{time}</span>
          </p>
          <VoicemailPlayer url={url} callId={callId} unavailable={t.voicemailUnavailable} />
        </div>
      </div>
    );
  }

  if (event === 'ai_summary') {
    return (
      <div className="mx-auto my-2 w-full max-w-md px-4" data-testid="desk-inbox-call-summary">
        <div className="rounded-lg border bg-muted/40 p-3">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Sparkles className="h-3.5 w-3.5" />
            {t.summary}
            <span className="ml-auto font-normal text-muted-foreground">{time}</span>
          </p>
          <p className="whitespace-pre-wrap text-sm text-foreground">{message.body}</p>
        </div>
      </div>
    );
  }

  const Icon = PHONE_EVENT_ICONS[event] ?? PhoneIncoming;
  return (
    <p
      className="flex items-center justify-center gap-1 px-4 py-2 text-center text-xs text-muted-foreground"
      data-testid="desk-inbox-phone-event"
      data-event={event}
    >
      <Icon className="h-3 w-3 flex-shrink-0" />
      {message.body} · {time}
    </p>
  );
}
