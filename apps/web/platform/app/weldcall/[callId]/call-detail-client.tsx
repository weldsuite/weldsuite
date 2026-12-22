
import { useState } from 'react';
import Markdown from 'react-markdown';
import { usePermissions } from '@weldsuite/permissions/react';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { MeetingIntelligence } from '@/components/weldcrm/calls/meeting-intelligence';
import type { MeetingIntelligenceCall, TranscriptionActions, TranscriptionData } from '@/components/weldcrm/calls/meeting-intelligence';
import { usableTranscription } from '@/components/weldcrm/calls/meeting-intelligence/utils';
import {
  useDeleteVoipCall,
  useMintVoipCallRecordingLink,
  useTranscribeVoipCall,
  useVoipCallRecordingLink,
} from '@/hooks/queries/use-voip-calls-queries';
import type { VoipCall } from '@/lib/api/domains/call-intelligence';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { isFeatureAvailable } from '@/lib/edition';
import { getTranslations } from '@/lib/i18n';

export interface Transcription {
  id: string;
  status: string;
  fullText?: string;
  summary?: string;
  actionItems?: string[];
  speakerCount?: number;
  wordCount?: number;
  segments?: Array<{
    id: string;
    speaker?: string;
    speakerName?: string;
    text: string;
    startTime?: number;
    endTime?: number;
    start?: number;
    end?: number;
  }>;
}

interface CallDetailClientProps {
  call: VoipCall;
  transcription?: Transcription | null;
}

function formatPhoneNumber(number: string): string {
  if (!number) return '';
  const cleaned = number.replace(/[^\d+]/g, '');
  if (cleaned.startsWith('+') && cleaned.length > 7) {
    const countryCode = cleaned.slice(0, cleaned.length > 12 ? 3 : 2);
    const rest = cleaned.slice(countryCode.length);
    const groups = rest.match(/.{1,4}/g) || [];
    return `${countryCode} ${groups.join(' ')}`;
  }
  return number;
}

function normalizeTranscription(transcription?: Transcription | null, speakerFallback = 'Speaker'): TranscriptionData | null {
  if (!transcription) return null;

  return {
    id: transcription.id,
    status: transcription.status,
    fullText: transcription.fullText,
    summary: transcription.summary,
    actionItems: transcription.actionItems,
    speakerCount: transcription.speakerCount,
    wordCount: transcription.wordCount,
    segments: transcription.segments?.map((seg) => ({
      id: seg.id,
      speaker: seg.speaker || seg.speakerName || speakerFallback,
      speakerName: seg.speakerName,
      text: seg.text,
      start: seg.start ?? seg.startTime ?? 0,
      end: seg.end ?? seg.endTime ?? 0,
    })),
  };
}

export function CallDetailClient({ call, transcription }: Readonly<CallDetailClientProps>) {
  const { getClient } = useAppApiClient();
  const { can } = usePermissions();
  const deleteCallMut = useDeleteVoipCall();
  const transcribeMut = useTranscribeVoipCall();
  const t = getTranslations('weldmeet');
  const td = t.weldcall.callDetail;

  const phoneLabel = call.direction === 'inbound'
    ? call.fromNumberFormatted || formatPhoneNumber(call.fromNumber)
    : call.toNumberFormatted || formatPhoneNumber(call.toNumber);

  const subject = call.direction === 'inbound'
    ? td.inboundCallFrom.replace('{phoneLabel}', phoneLabel)
    : td.outboundCallTo.replace('{phoneLabel}', phoneLabel);

  // Normalize VoipCall to MeetingIntelligenceCall
  const normalizedCall: MeetingIntelligenceCall = {
    id: call.id,
    subject,
    date: call.initiatedAt,
    duration: call.duration || call.recordingDuration,
  };

  // Where the backend keeps no call audio (`call-transcription` unavailable),
  // nothing can transcribe a call: the Transcribe buttons go, and a row left
  // pending by an older version shows as no transcript rather than as a
  // transcription that never finishes (the status poll only starts for one).
  const canTranscribe = isFeatureAvailable('call-transcription');
  const normalizedTranscription = normalizeTranscription(transcription, td.speaker);
  const initialTranscription = canTranscribe ? normalizedTranscription : usableTranscription(normalizedTranscription);
  // The summary the server writes from the transcript; picked up again with
  // the transcript once a transcription finishes.
  const [summaryText, setSummaryText] = useState<string | null>(transcription?.summary || call.aiSummary || null);

  // A recording in WeldSuite's own storage (calls on LiveKit) plays through a
  // link that holds for an hour; a Telnyx recording is a URL on the row.
  const storedRecording = !!call.recordingStorageKey && !call.recordingStorageUrl;
  const recordingLink = useVoipCallRecordingLink(call.id, storedRecording);
  const mintRecordingLink = useMintVoipCallRecordingLink();
  const recordingUrl = call.recordingStorageUrl || recordingLink.data?.url || undefined;

  const onTranscribe: TranscriptionActions['onTranscribe'] = async (id) => {
    // The backend answers with `{ data: { id } }` on 201 and throws on failure.
    try {
      await transcribeMut.mutateAsync({ callId: id });
      return { success: true };
    } catch (error: unknown) {
      return { success: false, error: error instanceof Error ? error.message : getTranslations('weldcall').errors.transcriptionFailed };
    }
  };

  const onPollStatus: TranscriptionActions['onPollStatus'] = async (id) => {
    const client = await getClient();
    // `TranscriptionActions.onPollStatus` wants the status *object*
    // (`{ status, errorMessage }`), which is exactly the backend's `data` payload.
    const result = await client.get<{
      data: { exists: boolean; status?: string; errorMessage?: string };
    }>(`/call-intelligence/calls/${id}/transcription/status`);
    return { status: result.data };
  };

  const transcriptionActions: TranscriptionActions = {
    ...(canTranscribe ? { onTranscribe } : {}),
    onPollStatus,
    onFetchTranscription: async (id) => {
      const client = await getClient();
      // app-api returns the transcription row (with `segments`) under `data`,
      // and 404s when there isn't one yet — the client throws on 404.
      try {
        const result = await client.get<{ data: Transcription }>(
          `/call-intelligence/calls/${id}/transcription`,
        );
        if (!result.data) return { success: false, transcription: null };
        if (result.data.summary) setSummaryText(result.data.summary);
        return { success: true, transcription: normalizeTranscription(result.data, td.speaker) };
      } catch {
        return { success: false, transcription: null };
      }
    },
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteCallMut.mutateAsync(id);
      return { success: true };
    } catch (error: unknown) {
      return { success: false, error: error instanceof Error ? error.message : getTranslations('weldcall').errors.deleteFailed };
    }
  };

  // Gate the player on a recording that landed (a key or a URL on the row),
  // never on `isRecorded`: that flag says a recording was asked for when the
  // call was created, long before (and whether) one exists.
  const showSummary = canTranscribe || !!summaryText;
  return (
    <MeetingIntelligence
      call={normalizedCall}
      recordingUrl={recordingUrl}
      recordingUrlExpiresAt={storedRecording ? recordingLink.data?.expiresAt : undefined}
      onRefreshRecordingUrl={storedRecording ? () => mintRecordingLink(call.id) : undefined}
      mediaType="audio"
      initialTranscription={initialTranscription}
      transcriptionActions={transcriptionActions}
      transcriptEmptyHint={canTranscribe ? undefined : td.transcriptUnavailable}
      enableWeldAgent
      headerBadge={call.outcome === 'voicemail' ? <SoftBadge tone="neutral">{td.voicemailBadge}</SoftBadge> : undefined}
      onDelete={can('activities:delete') ? handleDelete : undefined}
      deleteLabels={{ menuItem: td.deleteCall, title: td.deleteCallTitle, description: td.deleteCallDescription }}
      deleteRedirectUrl="/weldcall/history"
      backUrl="/weldcall/history"
      breadcrumbs={[
        { label: 'WeldCall', href: '/weldcall' },
        { label: td.history, href: '/weldcall/history' },
        { label: phoneLabel || td.callDetails },
      ]}
      tabs={showSummary ? ['transcript', 'summary', 'speakers', 'meeting'] : ['transcript', 'speakers', 'meeting']}
      tabLabels={{ summary: td.summaryTab }}
      renderSummary={() =>
        summaryText ? (
          <div className="prose prose-sm max-w-none dark:prose-invert prose-headings:font-semibold">
            <Markdown>{summaryText}</Markdown>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{td.summaryEmpty}</p>
        )
      }
      layout="full-width"
    />
  );
}
