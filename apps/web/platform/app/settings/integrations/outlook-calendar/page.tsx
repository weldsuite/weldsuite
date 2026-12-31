import * as React from 'react';
import { Calendar, FileText, Globe } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from '@weldsuite/i18n/client';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { IntegrationDetailLayout } from '@/components/settings';
import { IntegrationDetailSkeleton } from '@/app/settings/integrations/skeletons';
import {
  useConnectProvider,
  useDisconnectIntegration,
  useIntegrationConnections,
} from '@/hooks/queries/use-integration-queries';
import { usePersonalWorkspace } from '@/hooks/use-personal-workspace';
import { useI18n } from '@/lib/i18n/provider';
import { CalendarSyncDetails } from '../calendar-sync-details';
import { connectErrorMessage } from '../connect-error';

const microsoftIcon = (className: string) => (
  <img
    src="https://api.iconify.design/logos/microsoft-icon.svg"
    className={className}
    // i18n-ignore: brand name
    alt="Microsoft"
  />
);

/** Two-way sync of WeldCalendar with a Microsoft 365 or Outlook.com calendar. */
export default function OutlookCalendarSettingsPage() {
  const { isPersonal } = usePersonalWorkspace();
  const { t } = useI18n();
  const st = useTranslations();
  const ts = t.settings.integrations.outlookCalendar;
  const [disconnectOpen, setDisconnectOpen] = React.useState(false);

  const { data: connectionsResult, isLoading } = useIntegrationConnections();
  const connectMutation = useConnectProvider();
  const disconnectMutation = useDisconnectIntegration();
  const connection = connectionsResult?.data?.find((c) => c.provider === 'microsoft_calendar');

  const handleConnect = async () => {
    const redirectUri = `${window.location.origin}/settings/integrations/outlook-calendar/callback`;
    try {
      const result = await connectMutation.mutateAsync({ provider: 'microsoft_calendar', redirectUri });
      const authorizeUrl = result?.data?.authorizeUrl;
      if (authorizeUrl) window.location.href = authorizeUrl;
      else toast.error(ts.messages.connectFailed);
    } catch (err) {
      toast.error(connectErrorMessage(err, ts.messages.connectFailed));
    }
  };

  const handleDisconnect = async () => {
    if (!connection) return;
    try {
      await disconnectMutation.mutateAsync(connection.id);
      toast.success(ts.messages.disconnected);
      setDisconnectOpen(false);
    } catch {
      toast.error(ts.messages.disconnectFailed);
    }
  };

  if (isLoading) return <IntegrationDetailSkeleton />;

  return (
    <>
      <IntegrationDetailLayout
        name={ts.title}
        outsideEuCode="microsoft_calendar"
        backHref={isPersonal ? '/settings/apps/weldcalendar' : undefined}
        description={ts.description}
        category={t.settings.integrations.list.categories.calendar}
        categoryIcon={Calendar}
        icon={microsoftIcon('h-6 w-6')}
        connected={Boolean(connection)}
        isWorking={connectMutation.isPending || disconnectMutation.isPending}
        connectLabel={ts.connectButton}
        disconnectLabel={t.settings.actions.disconnect}
        onConnect={handleConnect}
        onDisconnect={() => setDisconnectOpen(true)}
        provider="Microsoft"
        providerIcon={microsoftIcon('h-4 w-4')}
        resources={[
          { label: st('sweep.settings.integrationConnectionCard.website'), href: 'https://outlook.office.com/calendar', icon: Globe },
          {
            label: st('sweep.settings.integrationConnectionCard.documentation'),
            href: 'https://learn.microsoft.com/graph/outlook-calendar-concept-overview',
            icon: FileText,
          },
        ]}
        overview={ts.connectDescription}
      >
        {connection && (
          <div>
            <hr className="border-border/70 mb-10" />
            <CalendarSyncDetails connection={connection} />
          </div>
        )}
      </IntegrationDetailLayout>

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
