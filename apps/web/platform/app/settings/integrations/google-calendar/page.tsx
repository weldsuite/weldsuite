import * as React from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import {
  Calendar,
  Loader2,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Clock,
  Globe,
  FileText,
} from 'lucide-react';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { IntegrationDetailLayout } from '@/components/settings';
import { isFeatureAvailable } from '@/lib/edition';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { useWorkflowConnection } from '../workflow/use-workflow-connection';
import { WorkflowConnectionAction, WorkflowConnectionSectionView } from '../workflow/workflow-connection-section';
import { connectErrorMessage } from '../connect-error';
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
  useIntegrationConnections,
  useDisconnectIntegration,
  useTriggerSync,
  useConnectProvider,
  useIntegrationSyncLogs,
  type IntegrationConnection,
} from '@/hooks/queries/use-integration-queries';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { getLocale } from '@weldsuite/i18n';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

type GoogleCalendarConnection = IntegrationConnection & {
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

const googleIcon = (
  <img
    src="https://api.iconify.design/logos/google-icon.svg"
    className="h-4 w-4"
    // i18n-ignore: brand name
    alt="Google"
  />
);

const googleCalendarIcon = (
  <img
    src="https://api.iconify.design/logos/google-calendar.svg"
    className="h-6 w-6"
    // i18n-ignore: brand name
    alt="Google Calendar"
  />
);

export default function GoogleCalendarSettingsPage() {
  const { isPersonal } = usePersonalWorkspace();
  const { t, format } = useI18n();
  const st = useTranslations();
  const ts = t.settings.integrations.googleCalendar;
  const [disconnectOpen, setDisconnectOpen] = React.useState(false);

  const { data: connectionsResult, isLoading } = useIntegrationConnections();
  const connectMutation = useConnectProvider();
  const disconnectMutation = useDisconnectIntegration();
  const syncMutation = useTriggerSync();
  const workflow = useWorkflowConnection('google_calendar', ts.title);

  const connections = connectionsResult?.data;
  const gcalConnection = connections?.find(c => c.provider === 'google_calendar');

  const { data: logsResult } = useIntegrationSyncLogs(gcalConnection?.id || '');
  const syncLogs = logsResult?.data;

  const handleConnect = async () => {
    const redirectUri = `${window.location.origin}/settings/integrations/google-calendar/callback`;
    try {
      const result = await connectMutation.mutateAsync({ provider: 'google_calendar', redirectUri });
      const authorizeUrl = result?.data?.authorizeUrl;
      if (authorizeUrl) {
        window.location.href = authorizeUrl;
      } else {
        toast.error(ts.messages.connectFailed);
      }
    } catch (err) {
      toast.error(connectErrorMessage(err, ts.messages.connectFailed));
    }
  };

  const handleDisconnect = async () => {
    if (!gcalConnection) return;
    try {
      await disconnectMutation.mutateAsync(gcalConnection.id);
      toast.success(ts.messages.disconnected);
      setDisconnectOpen(false);
    } catch {
      toast.error(ts.messages.disconnectFailed);
    }
  };

  const handleSync = async () => {
    if (!gcalConnection) return;
    try {
      await syncMutation.mutateAsync(gcalConnection.id);
      toast.success(ts.messages.syncStarted);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : ts.messages.syncFailed);
    }
  };

  if (isLoading) {
    return <IntegrationDetailSkeleton />;
  }

  const connected = !!gcalConnection;
  // The calendar sync needs the install's Google OAuth client
  // (`google-calendar-sync`); the workflow connection below runs everywhere.
  const syncAvailable = isFeatureAvailable('google-calendar-sync');

  return (
    <>
      <IntegrationDetailLayout
        name={ts.title}
        outsideEuCode="google_calendar"
        backHref={isPersonal ? '/settings/apps/weldcalendar' : undefined}
        description={ts.description}
        category={t.settings.integrations.list.categories.calendar}
        categoryIcon={Calendar}
        icon={googleCalendarIcon}
        connected={connected}
        canManage={syncAvailable}
        isWorking={connectMutation.isPending || disconnectMutation.isPending}
        connectLabel={ts.connectButton}
        disconnectLabel={t.settings.actions.disconnect}
        onConnect={handleConnect}
        onDisconnect={() => setDisconnectOpen(true)}
        provider="Google"
        providerIcon={googleIcon}
        // Without the sync, the workflow connection is the page's one connect: its button sits in the header.
        headerAction={syncAvailable ? undefined : <WorkflowConnectionAction state={workflow} outsideEuCode="google_calendar" />}
        resources={[
          { label: st('sweep.settings.integrationConnectionCard.website'), href: 'https://calendar.google.com', icon: Globe },
          { label: st('sweep.settings.integrationConnectionCard.documentation'), href: 'https://developers.google.com/calendar', icon: FileText },
        ]}
        overview={
          syncAvailable
            ? ts.connectDescription
            : format(t.settings.integrations.workflowConnections.overview, { provider: ts.title })
        }
      >
        {connected && gcalConnection && (
          <div>
            <hr className="border-border/70 mb-10" />

            <div className="space-y-6">
            {/* Stats */}
            <div className="grid grid-cols-3 divide-x divide-border border border-border rounded-lg overflow-hidden">
              <div className="px-5 py-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{ts.eventsSynced}</p>
                <p className="text-lg font-semibold mt-2 tabular-nums">{(gcalConnection as GoogleCalendarConnection).eventsSynced ?? 0}</p>
              </div>
              <div className="px-5 py-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{ts.calendarsSynced}</p>
                <p className="text-lg font-semibold mt-2 tabular-nums">{(gcalConnection as GoogleCalendarConnection).calendarsSynced ?? 0}</p>
              </div>
              <div className="px-5 py-4">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{ts.lastSync}</p>
                {gcalConnection.lastSyncAt ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <p className="text-sm mt-2 tabular-nums cursor-default w-fit">
                        {formatDate(gcalConnection.lastSyncAt, ts.never)}
                      </p>
                    </TooltipTrigger>
                    <TooltipContent>{formatDateExact(gcalConnection.lastSyncAt)}</TooltipContent>
                  </Tooltip>
                ) : (
                  <p className="text-sm font-medium mt-2 font-mono">{ts.never}</p>
                )}
              </div>
            </div>

            {/* Error banner */}
            {gcalConnection.lastError && (
              <div className="border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 rounded-lg p-4">
                <div className="flex items-start gap-2">
                  <XCircle className="h-4 w-4 text-red-500 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-sm font-medium text-red-700 dark:text-red-400">{ts.lastSyncFailed}</p>
                    <p className="text-sm text-red-600 dark:text-red-400/80 mt-0.5">{gcalConnection.lastError}</p>
                  </div>
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                onClick={handleSync}
                disabled={syncMutation.isPending || gcalConnection.status === 'syncing'}
              >
                {syncMutation.isPending || gcalConnection.status === 'syncing' ? (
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
          </div>
        )}
        <WorkflowConnectionSectionView
          state={workflow}
          type="google_calendar"
          providerName={ts.title}
          showAction={syncAvailable}
          // The sync above has its own connect: say that this is another one.
          connectLabel={syncAvailable ? ts.workflowConnectLabel : undefined}
          note={syncAvailable ? ts.workflowNote : undefined}
        />
      </IntegrationDetailLayout>

      {/* Disconnect confirmation */}
      <ConfirmDialog
        open={disconnectOpen}
        onOpenChange={setDisconnectOpen}
        title={ts.disconnectTitle}
        description={ts.disconnectDescription}
        confirmLabel={t.settings.actions.disconnect}
        variant="destructive"
        loading={disconnectMutation.isPending}
        onConfirm={handleDisconnect}
      />
    </>
  );
}
