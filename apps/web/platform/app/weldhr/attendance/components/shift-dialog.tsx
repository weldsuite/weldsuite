/** Add/edit shift dialog for the schedule tab. */

import { useState } from 'react';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { useTranslations } from '@weldsuite/i18n/client';
import type { HrShift } from '@weldsuite/app-api-client/domains/weldhr';
import { usePermissions } from '@weldsuite/permissions/react';
import {
  useAllHrAbsences,
  useCreateHrShift,
  useHrLeaveRequests,
  useHrShifts,
  useUpdateHrShift,
} from '@/hooks/queries/use-weldhr-queries';
import { formatClockRange, useTimeFormat } from '@/app/weldcalendar/lib/calendar-format';
import { CompanyPicker, EmployeePicker, errorMessage, formatDate, instantAt, minutesAfter, shiftIsoDate } from '../../components/shared';
import { timeOffOverlaps, toTimeOff } from './schedule-model';
import { useTimeOffText } from './schedule-parts';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { HrDateInput, HrTimeInput } from '@/app/weldhr/components/date-fields';

/** The local calendar day (`YYYY-MM-DD`) of a UTC instant, matching `timeOf`. */
export function dateOf(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function timeOf(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * A shift's times as entered ("HH:mm"). An end at or before the start is the
 * next morning: 22:00 → 06:00 is an eight-hour night shift. A break is
 * optional, but needs both ends and has to sit inside the shift.
 */
export function shiftWindow(start: string, end: string, breakStart: string, breakEnd: string) {
  const shiftMinutes = start && end ? minutesAfter(start, end) : 0;
  /** Minutes from the shift start to `time`, on the shift's own clock (past midnight for a night shift). */
  const offset = (time: string) => (time === start ? 0 : minutesAfter(start, time));
  const hasBreak = Boolean(breakStart || breakEnd);
  const breakInside = Boolean(breakStart && breakEnd) && offset(breakStart) < offset(breakEnd) && offset(breakEnd) <= shiftMinutes;
  return {
    shiftMinutes,
    endsNextDay: Boolean(start && end && end <= start),
    offset,
    hasBreak,
    breakValid: !hasBreak || breakInside,
  };
}

/**
 * What stands in the way of the shift as filled in: leave or sickness (the
 * shift can still be planned) and another shift at the same time (the server
 * refuses that one, so it says so before you press Save).
 */
function ShiftConflicts({
  employeeId,
  startsAt,
  endsAt,
  exceptShiftId,
}: Readonly<{ employeeId: string; startsAt: string; endsAt: string; exceptShiftId?: string }>) {
  const t = useTranslations();
  const { can } = usePermissions();
  const timeFormat = useTimeFormat();
  const timeOffText = useTimeOffText();
  const from = dateOf(startsAt);
  // A shift until midnight does not touch the next day.
  const to = dateOf(new Date(new Date(endsAt).getTime() - 60_000).toISOString());

  const { data: leave } = useHrLeaveRequests({ employeeId, status: 'approved,pending', from, to }, { enabled: can('leave:read') });
  const { data: absences } = useAllHrAbsences({ from, to }, { enabled: can('absences:read') });
  // The day before too: a night shift that ends this morning.
  const { data: shifts } = useHrShifts({ employeeId, from: shiftIsoDate(from, -1), to });

  const timeOff = toTimeOff(leave ?? [], absences?.data ?? []).filter(
    (item) => item.employeeId === employeeId && timeOffOverlaps(item, from, to),
  );
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const overlapping = (shifts ?? []).filter(
    (other) =>
      other.employeeId === employeeId &&
      other.id !== exceptShiftId &&
      new Date(other.startsAt) < end &&
      new Date(other.endsAt) > start,
  );

  // The status region is there before its text, so screen readers announce what appears in it.
  return (
    <output className="block space-y-2 empty:hidden">
      {timeOff.map((item) => (
        <InfoBanner key={item.id} variant="warning">
          {t('weldhr.attendance.schedule.form.timeOffWarning', { timeOff: timeOffText(item).title })}
        </InfoBanner>
      ))}
      {overlapping.map((other) => (
        <InfoBanner key={other.id} variant="danger">
          {t('weldhr.attendance.schedule.form.overlapWarning', {
            shift: `${formatDate(dateOf(other.startsAt))}, ${formatClockRange(new Date(other.startsAt), new Date(other.endsAt), timeFormat)}`,
          })}
        </InfoBanner>
      ))}
    </output>
  );
}

export function ShiftDialog({
  defaultEmployeeId,
  defaultEmployeeName,
  defaultWorkType,
  defaultDate,
  shift,
  onClose,
  onDelete,
  deleting,
}: Readonly<{
  defaultEmployeeId?: string | null;
  /** Shown for `defaultEmployeeId` until the picker has loaded that employee. */
  defaultEmployeeName?: string | null;
  /** Prefilled type of work for a new shift, e.g. the employee's job title. */
  defaultWorkType?: string | null;
  defaultDate?: string;
  shift?: HrShift;
  onClose: () => void;
  onDelete?: () => void;
  deleting?: boolean;
}>) {
  const t = useTranslations();
  const createShift = useCreateHrShift();
  const updateShift = useUpdateHrShift();

  const [employeeId, setEmployeeId] = useState<string | null>(shift?.employeeId ?? defaultEmployeeId ?? null);
  const [employeeLabel, setEmployeeLabel] = useState<string | null>(shift?.employeeName ?? defaultEmployeeName ?? null);
  const [companyId, setCompanyId] = useState<string | null>(shift?.companyId ?? null);
  const [companyLabel, setCompanyLabel] = useState<string | null>(shift?.companyName ?? null);
  const [date, setDate] = useState(shift ? dateOf(shift.startsAt) : defaultDate ?? '');
  const [start, setStart] = useState(shift ? timeOf(shift.startsAt) : '09:00');
  const [end, setEnd] = useState(shift ? timeOf(shift.endsAt) : '17:00');
  const [workType, setWorkType] = useState(shift ? shift.workType ?? '' : defaultWorkType ?? '');
  const [breakStart, setBreakStart] = useState(shift?.breakStartsAt ? timeOf(shift.breakStartsAt) : '');
  const [breakEnd, setBreakEnd] = useState(shift?.breakEndsAt ? timeOf(shift.breakEndsAt) : '');
  const [notes, setNotes] = useState(shift?.notes ?? '');
  const [failure, setFailure] = useState<string | null>(null);

  const pending = createShift.isPending || updateShift.isPending;
  const { shiftMinutes, endsNextDay, offset, hasBreak, breakValid } = shiftWindow(start, end, breakStart, breakEnd);
  const canSubmit = Boolean(employeeId && date && start && end) && breakValid && !pending;

  let submitLabel: string;
  if (pending) submitLabel = t('weldhr.attendance.schedule.form.saving');
  else if (shift) submitLabel = t('weldhr.attendance.schedule.form.save');
  else submitLabel = t('weldhr.attendance.schedule.form.create');

  async function submit() {
    if (!employeeId || !date) return;
    setFailure(null);
    try {
      const startsAt = instantAt(date, start);
      const endsAt = instantAt(date, start, shiftMinutes);
      const details = {
        companyId,
        startsAt,
        endsAt,
        workType: workType.trim() || null,
        breakStartsAt: hasBreak ? instantAt(date, start, offset(breakStart)) : null,
        breakEndsAt: hasBreak ? instantAt(date, start, offset(breakEnd)) : null,
        notes: notes.trim() || null,
      };
      if (shift) {
        await updateShift.mutateAsync({ id: shift.id, ...details });
      } else {
        await createShift.mutateAsync({ employeeId, ...details });
      }
      onClose();
    } catch (err) {
      setFailure(errorMessage(err, t('weldhr.attendance.schedule.form.failed')));
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader className="mb-2">
          <DialogTitle>{shift ? t('weldhr.attendance.schedule.editShift') : t('weldhr.attendance.schedule.addShift')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <ErrorBanner error={failure} />

          <div className="space-y-1.5">
            <Label>{t('weldhr.attendance.schedule.form.employee')}</Label>
            <EmployeePicker
              value={employeeId}
              valueLabel={employeeLabel}
              disabled={Boolean(shift)}
              onChange={(id, label) => {
                setEmployeeId(id);
                setEmployeeLabel(label);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <Label>{t('weldhr.attendance.schedule.form.client')}</Label>
            <CompanyPicker
              value={companyId}
              valueLabel={companyLabel}
              allowClear
              onChange={(id, label) => {
                setCompanyId(id);
                setCompanyLabel(label);
              }}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="hr-shift-work-type">{t('weldhr.attendance.schedule.form.workType')}</Label>
            <Input
              id="hr-shift-work-type"
              value={workType}
              maxLength={100}
              placeholder={t('weldhr.attendance.schedule.form.workTypePlaceholder')}
              onChange={(e) => setWorkType(e.target.value)}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="hr-shift-date">{t('weldhr.attendance.schedule.form.date')}</Label>
            <HrDateInput id="hr-shift-date" value={date} onChange={setDate} />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="hr-shift-start">{t('weldhr.attendance.schedule.form.start')}</Label>
              <HrTimeInput id="hr-shift-start" value={start} onChange={setStart} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hr-shift-end">{t('weldhr.attendance.schedule.form.end')}</Label>
              <HrTimeInput id="hr-shift-end" value={end} onChange={setEnd} />
              {endsNextDay && <p className="text-xs text-muted-foreground">{t('weldhr.attendance.schedule.form.nextDay')}</p>}
            </div>
          </div>

          {employeeId && date && start && end && (
            <ShiftConflicts
              employeeId={employeeId}
              startsAt={instantAt(date, start)}
              endsAt={instantAt(date, start, shiftMinutes)}
              exceptShiftId={shift?.id}
            />
          )}

          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="hr-shift-break-start">{t('weldhr.attendance.schedule.form.breakStart')}</Label>
                <HrTimeInput
                  id="hr-shift-break-start"
                  clearable
                  value={breakStart}
                  aria-invalid={!breakValid}
                  onChange={setBreakStart}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="hr-shift-break-end">{t('weldhr.attendance.schedule.form.breakEnd')}</Label>
                <HrTimeInput
                  id="hr-shift-break-end"
                  clearable
                  value={breakEnd}
                  aria-invalid={!breakValid}
                  onChange={setBreakEnd}
                />
              </div>
            </div>
            {!breakValid && <p className="text-xs text-destructive">{t('weldhr.attendance.schedule.form.breakInvalid')}</p>}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="hr-shift-notes">{t('weldhr.attendance.schedule.form.notes')}</Label>
            <Textarea id="hr-shift-notes" value={notes ?? ''} onChange={(e) => setNotes(e.target.value)} rows={2} />
          </div>
        </div>

        <DialogFooter className="sm:justify-between">
          {shift && onDelete ? (
            <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={onDelete} disabled={deleting}>
              {t('weldhr.attendance.schedule.deleteShift')}
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              {t('weldhr.attendance.schedule.form.cancel')}
            </Button>
            <Button onClick={() => void submit()} disabled={!canSubmit}>
              {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {submitLabel}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
