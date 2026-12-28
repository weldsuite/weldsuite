import { z } from 'zod';
import { FolderOpen } from 'lucide-react';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { useDriveFiles } from '@/hooks/queries/use-drive-queries';
import { useWorkspaceMembers } from '@/hooks/queries/use-weldchat-queries';
import { useI18n } from '@/lib/i18n/provider';
import { DriveCard, LoadFailedCard, type FileRow } from '@/components/home/app-cards';
import { retryFailed, useHomeTime, type HomeTime, uiLocale } from '../common';
import type { HomeWidgetDefinition } from '../types';

const welddriveRecentSchema = z.object({
  maxCount: z.number().refine((n) => [5, 10, 20].includes(n)).default(10),
});
export type WelddriveRecentSettings = z.infer<typeof welddriveRecentSchema>;

export interface ApiFile {
  id: string;
  name?: string;
  mimeType?: string;
  fileSize?: number;
  uploadedById?: string | null;
  updatedAt?: string;
}

function formatSize(bytes: number | undefined): string {
  if (!bytes || bytes < 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function extFromName(name: string | undefined): { stem: string; ext: string } {
  if (!name) return { stem: '—', ext: '' };
  const dot = name.lastIndexOf('.');
  if (dot < 0) return { stem: name, ext: '' };
  return { stem: name.slice(0, dot), ext: name.slice(dot + 1) };
}

function relativeWhen(iso: string | undefined, tm: HomeTime): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60_000);
  if (diffMin < 60) return tm.minutesAgo(Math.max(1, diffMin));
  if (diffMin < 1440) return tm.hoursAgo(Math.floor(diffMin / 60));
  const diffDays = Math.floor(diffMin / 1440);
  if (diffDays === 1) return tm.yesterday;
  if (diffDays < 7) return tm.days(diffDays);
  return d.toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric' });
}

export function mapFile(api: ApiFile, names: ReadonlyMap<string, string>, tm: HomeTime): FileRow {
  const { stem, ext } = extFromName(api.name);
  return {
    name: stem,
    ext: ext.toLowerCase(),
    size: formatSize(api.fileSize),
    author: (api.uploadedById && names.get(api.uploadedById)) || '—',
    when: relativeWhen(api.updatedAt, tm),
  };
}

function Render({ settings }: Readonly<{ settings: WelddriveRecentSettings }>) {
  const tm = useHomeTime();
  const res = useDriveFiles({ pageSize: settings.maxCount, sortBy: 'updatedAt', sortOrder: 'desc' });
  const apiRows = ((res.data as { data?: ApiFile[] } | undefined)?.data ?? []) as ApiFile[];
  const members = useWorkspaceMembers();
  const names = new Map((members.data?.data ?? []).map((m) => [m.userId, m.name ?? '']));
  const rows = apiRows.map((row) => mapFile(row, names, tm)).slice(0, settings.maxCount);
  const retry = retryFailed(res);
  if (retry) return <LoadFailedCard onRetry={retry} />;
  return <DriveCard rows={rows} isLoading={res.isLoading} />;
}

function SettingsForm({ value, onChange }: Readonly<{ value: WelddriveRecentSettings; onChange: (next: WelddriveRecentSettings) => void }>) {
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

export const welddriveRecentWidget: HomeWidgetDefinition<WelddriveRecentSettings> = {
  id: 'welddrive-recent',
  module: 'welddrive',
  icon: FolderOpen,
  schema: welddriveRecentSchema,
  defaultSettings: welddriveRecentSchema.parse({}),
  HomeRender: Render,
  SettingsForm,
};
