import { useTranslations } from '@weldsuite/i18n/client';
import { getLocale } from '@weldsuite/i18n';
import { Loader2, RefreshCw, CheckCircle2, XCircle, Clock } from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@weldsuite/ui/components/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@weldsuite/ui/components/tooltip';
import { toast } from 'sonner';
import {
  useIntegrationSyncLogs,
  useTriggerSync,
  type IntegrationConnection,
} from '@/hooks/queries/use-integration-queries';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { useI18n } from '@/lib/i18n/provider';

type SyncedCalendarConnection = IntegrationConnection & {
  eventsSynced?: number;
  calendarsSynced?: number;
};

function formatDate(dateStr: string | null, neverLabel: string): string {
  if (!dateStr) return neverLabel;
  const d = new Date(dateStr);
  const isCurrentYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleString(getIntlLocale(getLocale()), {
    ...(isCurrentYear ? {} : { year: 'numeric' }),
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatDateExact(dateStr: string | null): string {
  if (!dateStr) return '';
  const d = new Date(dateStr);
  return d.toLocaleString(getIntlLocale(getLocale()), {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  });
}

type SyncTriggerLabels = {
  manualSync: string;
  scheduledSync: string;
  webhookUpdate: string;
  sync: string;
};

function syncTriggerLabel(triggeredBy: string, labels: SyncTriggerLabels): string {
  switch (triggeredBy) {
    case 'manual':
      return labels.manualSync;
    case 'scheduled':
      return labels.scheduledSync;
    case 'webhook':
      return labels.webhookUpdate;
    default:
      return labels.sync;
  }
}

/** A connected calendar's (Google's, Outlook's) figures, its "Sync now" and its latest syncs. */
export function CalendarSyncDetails({ connection }: Readonly<{ connection: SyncedCalendarConnection }>) {
  const { t } = useI18n();
  const st = useTranslations();
  // The words are the same for every calendar.
  const ts = t.settings.integrations.googleCalendar;
  const syncMutation = useTriggerSync();
  const { data: logsResult } = useIntegrationSyncLogs(connection.id);
  const syncLogs = logsResult?.data;

  const handleSync = async () => {
    try {
      await syncMutation.mutateAsync(connection.id);
      toast.success(ts.messages.syncStarted);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ts.messages.syncFailed);
    }
  };

  return (
      <div className="space-y-6">
      {/* Stats */}
      <div className="grid grid-cols-3 divide-x divide-border border border-border rounded-lg overflow-hidden">
        <div className="px-5 py-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{ts.eventsSynced}</p>
          <p className="text-lg font-semibold mt-2 tabular-nums">{connection.eventsSynced ?? 0}</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{ts.calendarsSynced}</p>
          <p className="text-lg font-semibold mt-2 tabular-nums">{connection.calendarsSynced ?? 0}</p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{ts.lastSync}</p>
          {connection.lastSyncAt ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <p className="text-sm mt-2 tabular-nums cursor-default w-fit">
                  {formatDate(connection.lastSyncAt, ts.never)}
                </p>
              </TooltipTrigger>
              <TooltipContent>{formatDateExact(connection.lastSyncAt)}</TooltipContent>
            </Tooltip>
          ) : (
            <p className="text-sm font-medium mt-2 font-mono">{ts.never}</p>
          )}
        </div>
      </div>

      {/* Error banner */}
      {connection.lastError && (
        <div className="border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 rounded-lg p-4">
          <div className="flex items-start gap-2">
            <XCircle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-medium text-red-700 dark:text-red-400">{ts.lastSyncFailed}</p>
              <p className="text-sm text-red-600 dark:text-red-400/80 mt-0.5">{connection.lastError}</p>
            </div>
          </div>
        </div>
      )}

      {/* Actions */}
      <div className="flex items-center gap-3">
        <Button
          variant="outline"
          onClick={handleSync}
          disabled={syncMutation.isPending || connection.status === 'syncing'}
        >
          {syncMutation.isPending || connection.status === 'syncing' ? (
            <>
              <Loader2 className="size-3.5 animate-spin" />
              {ts.syncingButton}
            </>
          ) : (
            <>
              <RefreshCw className="size-3.5" />
              {ts.syncNow}
            </>
          )}
        </Button>
      </div>

      {/* Sync logs */}
      {syncLogs && syncLogs.length > 0 && (
        <div>
          <h3 className="text-sm font-medium mb-3">{ts.recentActivity}</h3>
          <div className="border border-border rounded-lg overflow-hidden">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-[13.5px]">{st('sweep.settings.integrationConnectionCard.type')}</TableHead>
                  <TableHead className="text-[13.5px]">{st('sweep.settings.integrationConnectionCard.result')}</TableHead>
                  <TableHead className="w-[180px] text-right text-[13.5px]">{st('sweep.settings.integrationConnectionCard.date')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {syncLogs.slice(0, 10).map((log) => (
                  <TableRow key={log.id}>
                    <TableCell>
                      <div className="flex items-center gap-2 min-w-0">
                        {log.status === 'completed' && <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />}
                        {log.status === 'failed' && <XCircle className="h-4 w-4 text-red-500 shrink-0" />}
                        {log.status === 'running' && <Loader2 className="h-4 w-4 text-blue-500 animate-spin shrink-0" />}
                        {log.status === 'pending' && <Clock className="h-4 w-4 text-muted-foreground shrink-0" />}
                        <span className="truncate">
                          {syncTriggerLabel(log.triggeredBy, ts)}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">
                      {log.status === 'completed' && (
                        <>
                          {ts.completedSummary.replace('{created}', String(log.itemsCreated)).replace('{updated}', String(log.itemsUpdated))}
                          {log.itemsFailed > 0 && `, ${ts.failedCount.replace('{failed}', String(log.itemsFailed))}`}
                        </>
                      )}
                      {log.status === 'failed' && log.errorMessage && (
                        <span className="text-red-500">{log.errorMessage}</span>
                      )}
                    </TableCell>
                    <TableCell className={`text-right tabular-nums${log.createdAt ? '' : ' text-muted-foreground'}`}>
                      {log.createdAt ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span className="cursor-default">{formatDate(log.createdAt, ts.never)}</span>
                          </TooltipTrigger>
                          <TooltipContent>{formatDateExact(log.createdAt)}</TooltipContent>
                        </Tooltip>
                      ) : (
                        ts.never
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </div>
      )}
      </div>
  );
}
