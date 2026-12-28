import { z } from 'zod';
import { Video } from 'lucide-react';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useMeetings, type Meeting } from '@/hooks/queries/use-weldmeet-queries';
import { getHistoryParticipants } from '@/lib/weldmeet/meeting-people';
import { useI18n } from '@/lib/i18n/provider';
import { MeetHistoryCard, LoadFailedCard, type MeetingHistoryRow } from '@/components/home/app-cards';
import { retryFailed, useHomeTime, type HomeTime, uiLocale } from '../common';
import type { HomeWidgetDefinition } from '../types';

const weldmeetHistorySchema = z.object({
  maxCount: z.number().refine((n) => [5, 10, 20].includes(n)).default(10),
});
export type WeldmeetHistorySettings = z.infer<typeof weldmeetHistorySchema>;

function formatDate(iso: string | undefined, tm: HomeTime): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return tm.todayAt(d.toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' }));
  const diffDays = Math.floor((now.getTime() - d.getTime()) / 86_400_000);
  if (diffDays === 1) return tm.yesterday;
  return d.toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric' });
}

function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return '—';
  const min = Math.round(seconds / 60);
  if (min < 1) return `${seconds}s`;
  return min >= 60 ? `${Math.floor(min / 60)}h ${min % 60}m` : `${min}m`;
}

/** Statuses of a session without a recording to play. */
const NO_RECORDING = new Set(['failed', 'deleted', 'unavailable']);

export function mapMeeting(meeting: Meeting, tm: HomeTime): MeetingHistoryRow {
  const people = getHistoryParticipants(meeting);
  const recording = meeting.lastSession?.recordingStatus;
  return {
    title: meeting.title || '—',
    type: meeting.meetingType === 'audio' ? 'audio' : 'video',
    date: formatDate(meeting.lastSession?.startedAt ?? meeting.scheduledStart, tm),
    participants: people.slice(0, 3).map((person) => (person.name.charAt(0) || '?').toUpperCase()),
    totalParticipants: people.length,
    duration: formatDuration(meeting.lastSession?.duration),
    recorded: !!recording && !NO_RECORDING.has(recording),
  };
}

function Render({ settings }: Readonly<{ settings: WeldmeetHistorySettings }>) {
  const tm = useHomeTime();
  const res = useMeetings({ status: 'completed', pageSize: settings.maxCount, include: 'lastSession' });
  const rows = (res.data?.data ?? []).map((row) => mapMeeting(row, tm)).slice(0, settings.maxCount);
  const retry = retryFailed(res);
  if (retry) return <LoadFailedCard onRetry={retry} />;
  return <MeetHistoryCard rows={rows} isLoading={res.isLoading} />;
}

function SettingsForm({ value, onChange }: Readonly<{ value: WeldmeetHistorySettings; onChange: (next: WeldmeetHistorySettings) => void }>) {
  const { t } = useI18n();
  const f = t.weldsuiteHome.fields;
  return (
    <div>
      <Label className="mb-2 block">{f.maxRows}</Label>
      <Select value={String(value.maxCount)} onValueChange={(v) => onChange({ ...value, maxCount: Number(v) })}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>{[5, 10, 20].map((n) => <SelectItem key={n} value={String(n)}>{n}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}

export const weldmeetHistoryWidget: HomeWidgetDefinition<WeldmeetHistorySettings> = {
  id: 'weldmeet-history',
  module: 'weldmeet',
  icon: Video,
  schema: weldmeetHistorySchema,
  defaultSettings: weldmeetHistorySchema.parse({}),
  HomeRender: Render,
  SettingsForm,
};
