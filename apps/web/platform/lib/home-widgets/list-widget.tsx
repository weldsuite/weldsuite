import { z } from 'zod';
import type { LucideIcon } from 'lucide-react';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import { Label } from '@weldsuite/ui/components/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { RecordListCard, type RecordRow } from '@/components/home/app-cards';
import { useI18n } from '@/lib/i18n/provider';
import { uiLocale } from './common';
import type { HomeWidgetDefinition, WidgetId, WidgetModule } from './types';

const ROW_COUNTS = [5, 10, 20];

export const listWidgetSchema = z.object({
  maxCount: z
    .number()
    .refine((n) => ROW_COUNTS.includes(n))
    .default(10),
});
export type ListWidgetSettings = z.infer<typeof listWidgetSchema>;

type Headers = ReturnType<typeof useI18n>['t']['weldsuiteHome']['cards']['headers'];

/** The one setting of a list widget: how many rows it shows. */
function MaxRowsForm({
  value,
  onChange,
}: Readonly<{ value: ListWidgetSettings; onChange: (next: ListWidgetSettings) => void }>) {
  const { t } = useI18n();
  return (
    <div>
      <Label className="mb-2 block">{t.weldsuiteHome.fields.maxRows}</Label>
      <Select value={String(value.maxCount)} onValueChange={(v) => onChange({ ...value, maxCount: Number(v) })}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {ROW_COUNTS.map((n) => (
            <SelectItem key={n} value={String(n)}>
              {n}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/** A date as the APIs send it (ISO string or epoch ms), or none. */
type DateInput = string | number | Date | null | undefined;

/** A short date in the UI language ("12 Dec"), or a dash without one. */
export function shortDate(iso: DateInput): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric' });
}

/** A calendar day (`YYYY-MM-DD`) like `shortDate`, the same day in every time zone. */
export function shortDay(day: string): string {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString(uiLocale(), { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Newest first by a date field (ISO string or epoch ms); rows without one go last. */
export function byNewest<T>(rows: readonly T[], date: (row: T) => DateInput): T[] {
  const time = (row: T) => {
    const v = date(row);
    const n = v === null || v === undefined ? Number.NaN : new Date(v).getTime();
    return Number.isNaN(n) ? 0 : n;
  };
  return [...rows].sort((a, b) => time(b) - time(a));
}

/** A date and time in the UI language ("12 Dec, 14:30"), or a dash without one. */
export function shortDateTime(iso: DateInput): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(uiLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** An amount in its currency in the UI language ("€ 1.250,00"). */
export function money(amount: number | string | null | undefined, currency: string | null | undefined): string {
  const n = typeof amount === 'string' ? Number(amount) : amount;
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  try {
    return n.toLocaleString(uiLocale(), { style: 'currency', currency: currency || 'EUR' });
  } catch {
    return n.toLocaleString(uiLocale());
  }
}

/**
 * A widget that lists records of one app in `RecordListCard`, with a row
 * count as its only setting. `useRows` is a hook: it reads the app's query and
 * maps its records to rows. With `isError` the card says that it could not
 * load everything, instead of looking complete.
 */
export function listWidget({
  id,
  module,
  apps,
  icon,
  emptyKind,
  columns,
  useRows,
}: Readonly<{
  id: WidgetId;
  module: WidgetModule;
  apps?: readonly WidgetModule[];
  icon: LucideIcon;
  emptyKind: string;
  columns: (headers: Headers) => { title: string; status?: string; meta?: string };
  useRows: (maxCount: number) => { rows: RecordRow[]; isLoading: boolean; isError?: boolean };
}>): HomeWidgetDefinition<ListWidgetSettings> {
  function Render({ settings }: Readonly<{ settings: ListWidgetSettings }>) {
    const { t } = useI18n();
    const { rows, isLoading, isError } = useRows(settings.maxCount);
    const card = (
      <RecordListCard
        rows={rows.slice(0, settings.maxCount)}
        isLoading={isLoading}
        emptyKind={emptyKind}
        icon={icon}
        columns={columns(t.weldsuiteHome.cards.headers)}
      />
    );
    if (!isError) return card;
    return (
      <div role="alert" className="space-y-2">
        <InlineError>{t.weldsuiteHome.runtime.loadFailed}</InlineError>
        {rows.length > 0 && card}
      </div>
    );
  }
  return {
    id,
    module,
    apps,
    icon,
    schema: listWidgetSchema,
    defaultSettings: listWidgetSchema.parse({}),
    HomeRender: Render,
    SettingsForm: MaxRowsForm,
  };
}
