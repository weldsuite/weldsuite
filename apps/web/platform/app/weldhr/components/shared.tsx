/** Small pieces shared across the WeldHR pages. */

import { useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Check, ChevronDown, Loader2, X } from 'lucide-react';
import { MemberAvatar } from '@/components/member-avatar';
import { LinkedRecordStatus } from '@/components/objects/_shared/linked-record-row';
import { HR_EMPLOYEE_STATUS_TONE } from '@/components/objects/hr-employee/hr-employee-tabs';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from '@weldsuite/ui/components/command';
import { Popover, PopoverContent, PopoverTrigger } from '@weldsuite/ui/components/popover';
import { useTranslations } from '@weldsuite/i18n/client';
import type { HrKpiUnit } from '@weldsuite/app-api-client/domains/weldhr';
import { formatClock, useTimeFormat, type TimeFormat } from '@/app/weldcalendar/lib/calendar-format';
import { isApiError, isNetworkError } from '@weldsuite/api-client/client';
import { useAppApiClient } from '@/lib/api/use-app-api';
import { useHrEmployees } from '@/hooks/queries/use-weldhr-queries';
import { cn } from '@/lib/utils';

/**
 * What to tell the member about a failed request: the server's own words when
 * it refused something (they say why), else `fallback`. A server fault or a
 * lost connection only carries a technical text ("Internal server error").
 */
export function errorMessage(err: unknown, fallback: string): string {
  if (isNetworkError(err) || (isApiError(err) && err.status >= 500)) return fallback;
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * The error a list shows: none while it has data (a failed refetch keeps the
 * rows on screen), otherwise the query's error with a readable message.
 */
export function listLoadError(data: unknown, err: unknown, fallback: string): Error | null {
  if (data || !err) return null;
  return new Error(errorMessage(err, fallback));
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/**
 * The locale WeldHR formats dates and money in: the UI language with the
 * selected legal entity's region, as WeldBooks does (`weldbooksDateLocale`),
 * so an NL entity reads "17 Nov 2026" and "€ 12,34" in both (TASK-1471).
 * The WeldHR layout sets it while rendering, before its pages render;
 * undefined is the browser's locale.
 */
let hrFormatLocale: string | undefined;

export function setHrFormatLocale(locale: string | undefined): void {
  hrFormatLocale = locale;
}

/** `YYYY-MM-DD` (or ISO) → localised short date. Date-only strings are read as calendar dates, not UTC instants. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  return date.toLocaleDateString(hrFormatLocale, { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A day with its weekday, for schedules: "Tue 24 Nov 2026". */
export function formatWeekdayDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  return date.toLocaleDateString(hrFormatLocale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

/** A weekday's short name for a calendar header: "Mon". */
export function formatWeekdayShort(isoDate: string): string {
  return new Date(`${isoDate}T12:00:00`).toLocaleDateString(hrFormatLocale, { weekday: 'short' });
}

/** The month of a date or instant: "November 2026". */
export function formatMonth(value: string): string {
  const date = /^\d{4}-\d{2}(-\d{2})?$/.test(value) ? new Date(`${value.slice(0, 7)}-01T12:00:00`) : new Date(value);
  return date.toLocaleDateString(hrFormatLocale, { month: 'long', year: 'numeric' });
}

/** Clock time of an instant in the user's 12h/24h preference (the same one WeldCalendar and the roster use). */
export function formatTime(value: string | null | undefined, timeFormat: TimeFormat): string {
  if (!value) return '—';
  return formatClock(new Date(value), timeFormat);
}

/** `formatTime` bound to the signed-in user's clock preference. */
export function useFormatTime(): (value: string | null | undefined) => string {
  const timeFormat = useTimeFormat();
  return (value) => formatTime(value, timeFormat);
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  return new Date(value).toLocaleString(hrFormatLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** 485 → "8h 05m". */
export function formatMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return '—';
  const h = Math.floor(minutes / 60);
  const m = Math.abs(minutes % 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function formatKpiValue(value: number | null | undefined, unit: HrKpiUnit): string {
  if (value === null || value === undefined) return '—';
  switch (unit) {
    case 'percent':
      return `${Math.round(value * 10) / 10}%`;
    case 'seconds': {
      const m = Math.floor(value / 60);
      const s = Math.round(value % 60);
      return `${m}:${String(s).padStart(2, '0')}`;
    }
    case 'minutes':
      return formatMinutes(Math.round(value));
    case 'currency':
      return value.toLocaleString(hrFormatLocale, { maximumFractionDigits: 2 });
    default:
      return value.toLocaleString(hrFormatLocale, { maximumFractionDigits: 2 });
  }
}

/** 12.5 + "EUR" → "€ 12,50" in WeldHR's locale (see `setHrFormatLocale`); an unknown currency code falls back to "12.50 XYZ". */
export function formatMoney(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat(hrFormatLocale, { style: 'currency', currency }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency}`;
  }
}

export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function shiftIsoDate(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00`);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Mon–Fri days in [start, end], inclusive: the same default length the server gives a leave request. */
export function workingDaysBetween(start: string, end: string): number {
  if (!start || !end || end < start) return 0;
  let count = 0;
  for (let cursor = start; cursor <= end; cursor = shiftIsoDate(cursor, 1)) {
    const day = new Date(`${cursor}T12:00:00`).getDay();
    if (day !== 0 && day !== 6) count += 1;
    if (count > 400) break;
  }
  return count;
}

/**
 * A period's day count, or "Weekend" when it counts 0 because every day of it
 * is a Saturday or Sunday (a bare "0" next to a date reads as wrong data). An
 * open period (`endDate` null) runs to today.
 */
export function DayCount({
  days,
  startDate,
  endDate,
  format = String,
}: Readonly<{ days: number; startDate: string; endDate: string | null; format?: (days: number) => string }>) {
  const t = useTranslations();
  const last = (endDate ?? todayIso()).slice(0, 10);
  const first = startDate.slice(0, 10);
  if (days === 0 && last >= first && workingDaysBetween(first, last) === 0) {
    return (
      <span className="text-muted-foreground" title={t('weldhr.common.weekendHelp')}>
        {t('weldhr.common.weekend')}
      </span>
    );
  }
  return <span className="tabular-nums">{format(days)}</span>;
}

/** "HH:mm" → minutes after midnight. */
export function minutesOfDay(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

/**
 * Minutes from `start` to `time` on a clock that may pass midnight: an end
 * time at or before the start time is read as the next day (a night shift,
 * 22:00 → 06:00 is 480).
 */
export function minutesAfter(start: string, time: string): number {
  const diff = minutesOfDay(time) - minutesOfDay(start);
  return diff <= 0 ? diff + 24 * 60 : diff;
}

/** `date` + "HH:mm", moved `extraMinutes` later, as an ISO instant in the browser's zone. */
export function instantAt(date: string, time: string, extraMinutes = 0): string {
  const d = new Date(`${date}T${time}`);
  d.setMinutes(d.getMinutes() + extraMinutes);
  return d.toISOString();
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

// ---------------------------------------------------------------------------
// Badges
// ---------------------------------------------------------------------------

type Tone = 'success' | 'secondary' | 'destructive' | 'outline';

const STATUS_TONE: Record<string, Tone> = {
  // attendance
  present: 'success',
  late: 'outline',
  absent: 'destructive',
  excused: 'secondary',
  remote: 'secondary',
  half_day: 'secondary',
  // leave
  pending: 'outline',
  approved: 'success',
  rejected: 'destructive',
  cancelled: 'secondary',
  // sick reports (`completed` is shared with checklists below)
  ongoing: 'outline',
  // declarations (shares pending / approved / rejected / cancelled with leave)
  paid: 'secondary',
  // coaching / evaluations
  open: 'outline',
  acknowledged: 'success',
  closed: 'secondary',
  draft: 'secondary',
  submitted: 'outline',
  // milestones
  planned: 'secondary',
  in_progress: 'outline',
  achieved: 'success',
  missed: 'destructive',
  // checklists / portal
  completed: 'success',
  invited: 'outline',
  revoked: 'destructive',
  // open shifts (open / cancelled are shared with the groups above)
  full: 'secondary',
};

function employeeStatusTone(status: string) {
  return HR_EMPLOYEE_STATUS_TONE[status as keyof typeof HR_EMPLOYEE_STATUS_TONE] ?? 'gray';
}

/**
 * Status chip. `group` picks the i18n namespace under `weldhr.status.*`
 * (e.g. `employee`, `attendance`, `leave`), so the same raw value can have a
 * different label in different places.
 */
export function StatusBadge({ group, status }: Readonly<{ group: string; status: string }>) {
  const t = useTranslations();
  const translated = t(`weldhr.status.${group}.${status}`);
  const label = translated.startsWith('weldhr.') ? status : translated;
  // The same chip as in the employee's panel.
  if (group === 'employee') return <LinkedRecordStatus tone={employeeStatusTone(status)}>{label}</LinkedRecordStatus>;
  return <Badge variant={STATUS_TONE[status] ?? 'secondary'}>{label}</Badge>;
}

/** Colour band classes for an evaluation score. */
function scoreTone(score: number): string {
  if (score >= 85) return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300';
  if (score >= 70) return 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300';
  if (score >= 55) return 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300';
  return 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300';
}

/** Evaluation score 0–100 with a colour band. */
export function ScoreBadge({ score }: Readonly<{ score: number | null | undefined }>) {
  if (score === null || score === undefined) return <span className="text-muted-foreground">—</span>;
  return <span className={cn('inline-flex rounded-md px-1.5 py-0.5 text-xs font-medium tabular-nums', scoreTone(score))}>{score.toFixed(1)}</span>;
}

/**
 * An employee's avatar. Pass `userId` (the employee's linked workspace user) so
 * a linked employee shows their account picture; `src` is the HR record's own.
 */
export function EmployeeAvatar({
  name,
  src,
  userId,
  className,
}: Readonly<{ name: string; src?: string | null; userId?: string | null; className?: string }>) {
  return (
    <MemberAvatar
      userId={userId}
      name={name}
      picture={src}
      className={cn('h-8 w-8', className)}
      fallbackClassName="text-xs"
    />
  );
}

// ---------------------------------------------------------------------------
// Pickers
// ---------------------------------------------------------------------------

interface PickerOption {
  id: string;
  label: string;
  hint?: string | null;
}

function SearchPicker({
  value,
  valueLabel,
  options,
  loading,
  search,
  onSearch,
  onChange,
  placeholder,
  emptyLabel,
  emptyHint,
  allowClear,
  disabled,
  className,
}: Readonly<{
  value: string | null | undefined;
  valueLabel?: string | null;
  options: PickerOption[];
  loading: boolean;
  search: string;
  onSearch: (value: string) => void;
  onChange: (id: string | null, option: PickerOption | null) => void;
  placeholder: string;
  emptyLabel: string;
  /** Under the empty label, e.g. where to create the first record. */
  emptyHint?: ReactNode;
  allowClear?: boolean;
  disabled?: boolean;
  className?: string;
}>) {
  const [open, setOpen] = useState(false);
  const selected = options.find((o) => o.id === value);
  const label = selected?.label ?? valueLabel ?? null;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          className={cn('w-full justify-between font-normal', !label && 'text-muted-foreground', className)}
        >
          <span className="truncate">{label ?? placeholder}</span>
          <ChevronDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-(--radix-popover-trigger-width) min-w-64 p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={search} onValueChange={onSearch} placeholder={placeholder} />
          <CommandList>
            {loading ? (
              <div className="py-6 text-center text-sm text-muted-foreground">
                <Loader2 className="mx-auto h-4 w-4 animate-spin" />
              </div>
            ) : (
              <CommandEmpty>
                {emptyLabel}
                {emptyHint && <div className="mt-1 px-3 text-xs text-muted-foreground">{emptyHint}</div>}
              </CommandEmpty>
            )}
            {allowClear && value && (
              <CommandItem
                onSelect={() => {
                  onChange(null, null);
                  setOpen(false);
                }}
                className="text-muted-foreground"
              >
                <X className="mr-2 h-4 w-4" />
                —
              </CommandItem>
            )}
            {options.map((option) => (
              <CommandItem
                key={option.id}
                value={option.id}
                onSelect={() => {
                  onChange(option.id, option);
                  setOpen(false);
                }}
              >
                <Check className={cn('mr-2 h-4 w-4', option.id === value ? 'opacity-100' : 'opacity-0')} />
                <div className="min-w-0">
                  <p className="truncate">{option.label}</p>
                  {option.hint && <p className="truncate text-xs text-muted-foreground">{option.hint}</p>}
                </div>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

/** Pick an employee from the WeldHR directory (server-side search). */
export function EmployeePicker({
  value,
  valueLabel,
  onChange,
  placeholder,
  allowClear,
  disabled,
  excludeId,
  className,
}: Readonly<{
  value: string | null | undefined;
  valueLabel?: string | null;
  onChange: (id: string | null, label: string | null) => void;
  placeholder?: string;
  allowClear?: boolean;
  disabled?: boolean;
  excludeId?: string;
  className?: string;
}>) {
  const t = useTranslations();
  const [search, setSearch] = useState('');
  const { data, isLoading } = useHrEmployees({ search: search || undefined, limit: 30, status: 'onboarding,active,on_leave,offboarding' });
  const options = (data?.data ?? [])
    .filter((e) => e.id !== excludeId)
    .map((e) => ({ id: e.id, label: e.displayName, hint: e.jobTitle ?? e.email }));
  return (
    <SearchPicker
      value={value}
      valueLabel={valueLabel}
      options={options}
      loading={isLoading}
      search={search}
      onSearch={setSearch}
      onChange={(id, option) => onChange(id, option?.label ?? null)}
      placeholder={placeholder ?? t('weldhr.common.selectEmployee')}
      emptyLabel={t('weldhr.common.noResults')}
      allowClear={allowClear}
      disabled={disabled}
      className={className}
    />
  );
}

interface CompanyRow {
  id: string;
  displayName?: string | null;
  name?: string | null;
  domain?: string | null;
}

/** Pick a CRM company — the client account. */
export function CompanyPicker({
  value,
  valueLabel,
  onChange,
  placeholder,
  allowClear,
  disabled,
  className,
}: Readonly<{
  value: string | null | undefined;
  valueLabel?: string | null;
  onChange: (id: string | null, label: string | null) => void;
  placeholder?: string;
  allowClear?: boolean;
  disabled?: boolean;
  className?: string;
}>) {
  const t = useTranslations();
  const { getClient } = useAppApiClient();
  const [search, setSearch] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['weldhr', 'company-picker', search],
    queryFn: async () => {
      const client = await getClient();
      const qs = new URLSearchParams({ limit: '30' });
      if (search) qs.set('search', search);
      return client.get<{ data: CompanyRow[] }>(`/companies?${qs.toString()}`);
    },
    staleTime: 30_000,
  });
  const options = (data?.data ?? []).map((c) => ({ id: c.id, label: c.displayName || c.name || c.id, hint: c.domain ?? null }));
  // Client accounts are WeldCRM companies: with none yet, say where to make one.
  const emptyHint = search ? undefined : (
    <>
      {t('weldhr.common.noCompaniesHint')}{' '}
      <Link to="/weldcrm/companies" className="font-medium text-foreground underline-offset-4 hover:underline">
        {t('weldhr.common.openWeldCrm')}
      </Link>
    </>
  );
  return (
    <SearchPicker
      value={value}
      valueLabel={valueLabel}
      options={options}
      loading={isLoading}
      search={search}
      onSearch={setSearch}
      onChange={(id, option) => onChange(id, option?.label ?? null)}
      placeholder={placeholder ?? t('weldhr.common.selectClient')}
      emptyLabel={t('weldhr.common.noResults')}
      emptyHint={emptyHint}
      allowClear={allowClear}
      disabled={disabled}
      className={className}
    />
  );
}

interface PersonRow {
  id: string;
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  email?: string | null;
}

/** Pick a CRM person linked to a company — a client contact for portal access. */
export function PersonPicker({
  companyId,
  value,
  onChange,
  placeholder,
  disabled,
}: Readonly<{
  companyId: string | null | undefined;
  value: string | null | undefined;
  onChange: (id: string | null, label: string | null) => void;
  placeholder?: string;
  disabled?: boolean;
}>) {
  const t = useTranslations();
  const { getClient } = useAppApiClient();
  const [search, setSearch] = useState('');
  const { data, isLoading } = useQuery({
    queryKey: ['weldhr', 'person-picker', companyId, search],
    queryFn: async () => {
      const client = await getClient();
      const qs = new URLSearchParams({ limit: '30', companyId: companyId as string });
      if (search) qs.set('search', search);
      return client.get<{ data: PersonRow[] }>(`/people?${qs.toString()}`);
    },
    enabled: Boolean(companyId),
    staleTime: 30_000,
  });
  const options = (data?.data ?? []).map((p) => ({
    id: p.id,
    label: p.fullName || [p.firstName, p.lastName].filter(Boolean).join(' ') || p.email || p.id,
    hint: p.email ?? null,
  }));
  return (
    <SearchPicker
      value={value}
      options={options}
      loading={isLoading && Boolean(companyId)}
      search={search}
      onSearch={setSearch}
      onChange={(id, option) => onChange(id, option?.label ?? null)}
      placeholder={placeholder ?? t('weldhr.common.selectContact')}
      emptyLabel={t('weldhr.common.noResults')}
      disabled={disabled || !companyId}
    />
  );
}
