/** Leave → Balances: pick an employee, see allowance/used/pending/remaining per type. */

import { useState } from 'react';
import { Check, Pencil, X } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { Card } from '@weldsuite/ui/components/card';
import { Input } from '@weldsuite/ui/components/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import type { HrLeaveBalance } from '@weldsuite/app-api-client/domains/weldhr';
import { useTranslations } from '@weldsuite/i18n/client';
import { usePermissions } from '@weldsuite/permissions/react';
import { useHrLeaveBalances, useSetHrLeaveAllowance } from '@/hooks/queries/use-weldhr-queries';
import { cn } from '@/lib/utils';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import { EmployeePicker, errorMessage, todayIso } from '../../components/shared';
import { HrTabCardTableSkeleton } from '../../skeletons';

const CURRENT_YEAR = Number(todayIso().slice(0, 4));
const YEARS = [CURRENT_YEAR - 1, CURRENT_YEAR, CURRENT_YEAR + 1];

/** "24,5" or "24.5" → 24.5, an empty box → null (no allowance of their own); undefined when it is no number of days. */
function parseDays(input: string): number | null | undefined {
  const text = input.trim().replace(',', '.');
  if (text === '') return null;
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return undefined;
  const days = Number(text);
  return days <= 366 ? days : undefined;
}

/** What the box starts with: the allowance, or nothing when the leave is unlimited. */
function allowanceText(balance: HrLeaveBalance): string {
  return balance.allowance === null ? '' : String(balance.allowance);
}

export function BalancesTab() {
  const t = useTranslations();
  const { can } = usePermissions();
  const canEdit = can('leave:update');

  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [employeeLabel, setEmployeeLabel] = useState<string | null>(null);
  const [year, setYear] = useState(CURRENT_YEAR);
  const [editingTypeId, setEditingTypeId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');
  const [failure, setFailure] = useState<string | null>(null);

  const { data: balances, isLoading, error } = useHrLeaveBalances(employeeId ?? undefined, year);
  const setAllowance = useSetHrLeaveAllowance();

  const editDays = parseDays(editValue);

  /** Closes the box; an allowance typed for one person or year is never saved for another. */
  function stopEditing() {
    setEditingTypeId(null);
    setFailure(null);
  }

  async function saveAllowance(balance: HrLeaveBalance) {
    if (!employeeId || editDays === undefined) return;
    // Nothing typed: a default (or unlimited) stays the default instead of becoming a fixed number.
    if (editValue === allowanceText(balance)) {
      stopEditing();
      return;
    }
    setFailure(null);
    try {
      await setAllowance.mutateAsync({ employeeId, leaveTypeId: balance.leaveTypeId, year, days: editDays });
      setEditingTypeId(null);
    } catch (err) {
      setFailure(errorMessage(err, t('weldhr.leave.balances.saveFailed')));
    }
  }

  function renderAllowance(balance: HrLeaveBalance) {
    if (editingTypeId === balance.leaveTypeId) {
      return (
        <form
          className="space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            void saveAllowance(balance);
          }}
        >
          <div className="flex items-center gap-1">
            <Input
              autoFocus
              inputMode="decimal"
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && stopEditing()}
              aria-label={`${t('weldhr.leave.balances.allowanceDays')}: ${balance.name}`}
              aria-invalid={editDays === undefined}
              aria-describedby={`allowance-hint-${balance.leaveTypeId}`}
              className="h-7 w-20"
            />
            <Button
              type="submit"
              size="icon"
              variant="ghost"
              className="h-7 w-7"
              aria-label={t('weldhr.leave.balances.save')}
              disabled={editDays === undefined || setAllowance.isPending}
            >
              <Check className="h-3.5 w-3.5" />
            </Button>
            <Button type="button" size="icon" variant="ghost" className="h-7 w-7" aria-label={t('weldhr.common.cancel')} onClick={stopEditing}>
              <X className="h-3.5 w-3.5" />
            </Button>
          </div>
          <p
            id={`allowance-hint-${balance.leaveTypeId}`}
            className={cn('max-w-[240px] whitespace-normal text-xs', editDays === undefined ? 'text-destructive' : 'text-muted-foreground')}
          >
            {t(editDays === undefined ? 'weldhr.leave.balances.invalidDays' : 'weldhr.leave.balances.emptyHint')}
          </p>
        </form>
      );
    }
    if (balance.allowance === null) return t('weldhr.leave.balances.unlimited');
    if (balance.prorated) {
      return (
        <span>
          {balance.allowance}
          <span className="block text-xs text-muted-foreground">
            {t('weldhr.leave.balances.prorated', { full: balance.fullAllowance ?? balance.allowance })}
          </span>
        </span>
      );
    }
    return balance.allowance;
  }

  /** Negative = over the allowance (red); pending requests that would not fit = amber. */
  function renderRemaining(balance: HrLeaveBalance) {
    if (balance.remaining === null) return '—';
    if (balance.remaining < 0) {
      return (
        <span className="font-medium text-destructive">
          {balance.remaining}
          <span className="block text-xs font-normal">{t('weldhr.leave.balances.overBy', { days: -balance.remaining })}</span>
        </span>
      );
    }
    if (balance.pending > balance.remaining) {
      return (
        <span>
          {balance.remaining}
          <span className="block text-xs text-amber-700 dark:text-amber-400">
            {t('weldhr.leave.balances.pendingExceeds', { days: Math.round((balance.pending - balance.remaining) * 10) / 10 })}
          </span>
        </span>
      );
    }
    return balance.remaining;
  }

  function renderContent() {
    if (!employeeId) {
      return (
        <Card>
          <EmptyText>{t('weldhr.leave.balances.selectEmployee')}</EmptyText>
        </Card>
      );
    }
    if (isLoading) return <HrTabCardTableSkeleton />;
    if (!balances || balances.length === 0) {
      return (
        <Card>
          <EmptyText>{t('weldhr.leave.balances.empty')}</EmptyText>
        </Card>
      );
    }
    return (
      <Card className="overflow-hidden p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('weldhr.leave.balances.table.type')}</TableHead>
              <TableHead>{t('weldhr.leave.balances.table.allowance')}</TableHead>
              <TableHead>{t('weldhr.leave.balances.table.used')}</TableHead>
              <TableHead>{t('weldhr.leave.balances.table.pending')}</TableHead>
              <TableHead>{t('weldhr.leave.balances.table.remaining')}</TableHead>
              {canEdit && <TableHead />}
            </TableRow>
          </TableHeader>
          <TableBody>
            {balances.map((balance) => (
              <TableRow key={balance.leaveTypeId}>
                <TableCell>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: balance.color ?? '#94a3b8' }} />
                    {balance.name}
                  </span>
                </TableCell>
                <TableCell>{renderAllowance(balance)}</TableCell>
                <TableCell>{balance.used}</TableCell>
                <TableCell>{balance.pending}</TableCell>
                <TableCell>{renderRemaining(balance)}</TableCell>
                {canEdit && (
                  <TableCell>
                    {editingTypeId !== balance.leaveTypeId && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-7 w-7"
                        aria-label={`${t('weldhr.leave.balances.editAllowance')}: ${balance.name}`}
                        onClick={() => {
                          setFailure(null);
                          setEditingTypeId(balance.leaveTypeId);
                          setEditValue(allowanceText(balance));
                        }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
    );
  }

  const content = renderContent();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-64 space-y-1">
          <label className="text-xs text-muted-foreground">{t('weldhr.attendance.records.filters.employee')}</label>
          <EmployeePicker
            value={employeeId}
            valueLabel={employeeLabel}
            onChange={(id, label) => {
              setEmployeeId(id);
              setEmployeeLabel(label);
              stopEditing();
            }}
          />
        </div>
        <div className="w-28 space-y-1">
          <label className="text-xs text-muted-foreground">{t('weldhr.leave.balances.year')}</label>
          <Select
            value={String(year)}
            onValueChange={(v) => {
              setYear(Number(v));
              stopEditing();
            }}
          >
            <SelectTrigger className="w-full" aria-label={t('weldhr.leave.balances.year')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {YEARS.map((y) => (
                <SelectItem key={y} value={String(y)}>
                  {y}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <ErrorBanner error={failure ?? (error ? errorMessage(error, t('weldhr.leave.balances.loadFailed')) : null)} />

      {content}
    </div>
  );
}
