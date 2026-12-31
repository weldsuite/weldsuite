import * as React from 'react';
import { useI18n } from '@/lib/i18n/provider';
import { useTranslations } from '@weldsuite/i18n/client';
import { Calendar, Globe, FileText } from 'lucide-react';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { IntegrationDetailLayout } from '@/components/settings';
import { isFeatureAvailable } from '@/lib/edition';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { useWorkflowConnection } from '../workflow/use-workflow-connection';
import { WorkflowConnectionAction, WorkflowConnectionSectionView } from '../workflow/workflow-connection-section';
import { connectErrorMessage } from '../connect-error';
import { CalendarSyncDetails } from '../calendar-sync-details';
import { toast } from 'sonner';
import {
  useIntegrationConnections,
  useDisconnectIntegration,
  useConnectProvider,
} from '@/hooks/queries/use-integration-queries';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';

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
  const workflow = useWorkflowConnection('google_calendar', ts.title);

  const connections = connectionsResult?.data;
  const gcalConnection = connections?.find(c => c.provider === 'google_calendar');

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

            <CalendarSyncDetails connection={gcalConnection} />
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
