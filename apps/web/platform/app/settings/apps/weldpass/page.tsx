import { useState } from 'react';
import { LayoutTemplate, ShieldAlert, Smartphone } from 'lucide-react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { toast } from 'sonner';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { InlineSpinner } from '@weldsuite/ui/components/page-loader';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { SettingRow, SettingsSection } from '@weldsuite/ui/components/settings-layout';
import { SoftBadge } from '@weldsuite/ui/components/soft-badge';
import { Switch } from '@weldsuite/ui/components/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@weldsuite/ui/components/table';
import { usePermissions } from '@weldsuite/permissions/react';
import type { WeldPassDevice } from '@weldsuite/app-api-client/domains/weldpass-devices';
import {
  useRevokeWeldPassDevice,
  useUpdateWeldPassSettings,
  useWeldPassDevices,
  useWeldPassSettings,
} from '@/hooks/queries/use-weldpass-devices-queries';
import { useI18n } from '@/lib/i18n/provider';
import { TimeAgo, errorMessage } from '@/app/weldpass/components/shared';
import { LeaksTab } from './leaks-tab';
import { TemplatesTab } from './templates-tab';

const TABS = ['offline', 'templates', 'leaks'] as const;
type SettingsTab = (typeof TABS)[number];
const DEFAULT_TAB: SettingsTab = 'offline';

function isSettingsTab(value: string | undefined): value is SettingsTab {
  return (TABS as readonly (string | undefined)[]).includes(value);
}

function OfflineCopySetting() {
  const { t } = useI18n();
  const to = t.settings.weldpass.offline;
  const { can } = usePermissions();
  const canManage = can('passwords:manage');
  const { data, isLoading, isError, refetch } = useWeldPassSettings();
  const update = useUpdateWeldPassSettings();

  if (isLoading) return <InlineSpinner />;
  if (isError || !data) return <ErrorState message={to.loadFailed} onRetry={() => void refetch()} />;

  const save = (offlineCopies: boolean) => {
    update.mutate(offlineCopies, {
      onSuccess: () => toast.success(to.saved),
      onError: (error) => toast.error(errorMessage(error, to.saveFailed)),
    });
  };

  return (
    <SettingsSection title={to.title}>
      <SettingRow
        label={to.switchLabel}
        description={canManage ? to.switchDescription : `${to.switchDescription} ${to.readOnlyHint}`}
        htmlFor="weldpass-offline-copies"
        descriptionId="weldpass-offline-copies-description"
      >
        <Switch
          id="weldpass-offline-copies"
          checked={data.offlineCopies}
          onCheckedChange={save}
          disabled={!canManage || update.isPending}
          aria-describedby="weldpass-offline-copies-description"
        />
      </SettingRow>
    </SettingsSection>
  );
}

/** Revoke stays in view at the right edge when the table is wider than the screen. */
const REVOKE_COLUMN = 'sticky right-0 bg-background';

function DevicesSection() {
  const { t } = useI18n();
  const td = t.settings.weldpass.devices;
  const { can } = usePermissions();
  // Managers see every phone in the workspace and who owns it; everyone else their own.
  const canManage = can('passwords:manage');
  const { data: devices, isLoading, isError, refetch } = useWeldPassDevices(canManage);
  const revoke = useRevokeWeldPassDevice();
  const [revoking, setRevoking] = useState<WeldPassDevice | null>(null);

  const confirmRevoke = async () => {
    if (!revoking) return;
    try {
      await revoke.mutateAsync(revoking.id);
      toast.success(td.revoked);
      setRevoking(null);
    } catch (error) {
      toast.error(errorMessage(error, td.revokeFailed));
    }
  };

  return (
    <SettingsSection title={td.title} description={canManage ? td.descriptionAll : td.descriptionOwn}>
      {isLoading && <InlineSpinner />}
      {!isLoading && (isError || !devices) && <ErrorState message={td.loadFailed} onRetry={() => void refetch()} />}
      {devices && (
        // A focusable, named section (a region landmark), so the table scrolls by keyboard on a narrow screen.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        <section tabIndex={0} aria-labelledby="weldpass-devices-caption" className="@container overflow-hidden rounded-md border">
          <Table>
            <caption id="weldpass-devices-caption" className="sr-only">
              {td.caption}
            </caption>
            <TableHeader>
              <TableRow>
                <TableHead scope="col">{td.name}</TableHead>
                <TableHead scope="col" className="hidden @lg:table-cell">{td.platform}</TableHead>
                <TableHead scope="col" className="hidden @2xl:table-cell">{td.added}</TableHead>
                <TableHead scope="col">{td.lastSync}</TableHead>
                <TableHead scope="col">{td.status}</TableHead>
                <TableHead scope="col" className={REVOKE_COLUMN}>
                  <span className="sr-only">{td.revoke}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {devices.length === 0 && (
                <TableRow>
                  <TableCell colSpan={6} className="h-24 text-center text-sm text-muted-foreground">
                    {td.empty}
                  </TableCell>
                </TableRow>
              )}
              {devices.map((device) => {
                const active = !device.revokedAt;
                return (
                  <TableRow key={device.id}>
                    {/* The owner sits under the name and the version under the platform:
                        columns of their own do not fit the settings width. */}
                    <TableHead scope="row" className="h-auto max-w-40 py-2 font-medium">
                      <span className="block truncate" title={device.name}>
                        {device.name}
                      </span>
                      {canManage && (
                        <span className="block truncate text-xs font-normal text-muted-foreground">
                          <span className="sr-only">{td.owner}: </span>
                          {device.userName || device.userEmail || t.flowApprovals.common.unknownMember}
                        </span>
                      )}
                    </TableHead>
                    <TableCell className="hidden @lg:table-cell">
                      <span className="block">{td.platforms[device.platform]}</span>
                      {device.appVersion && (
                        <span className="block text-xs text-muted-foreground">
                          <span className="sr-only">{td.appVersion}: </span>
                          {device.appVersion}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap @2xl:table-cell">
                      <TimeAgo value={device.createdAt} />
                    </TableCell>
                    <TableCell className="whitespace-normal">
                      {device.lastSyncAt ? <TimeAgo value={device.lastSyncAt} /> : td.neverSynced}
                    </TableCell>
                    <TableCell>
                      <SoftBadge tone={active ? 'success' : 'neutral'}>
                        {active ? td.statusActive : td.statusRevoked}
                      </SoftBadge>
                    </TableCell>
                    <TableCell className={`${REVOKE_COLUMN} text-right`}>
                      {active && (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-label={td.revokeLabel.replace('{name}', device.name)}
                          onClick={() => setRevoking(device)}
                        >
                          {td.revoke}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </section>
      )}

      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title={td.revokeTitle.replace('{name}', revoking?.name ?? '')}
        description={td.revokeDescription}
        confirmLabel={td.revoke}
        variant="destructive"
        onConfirm={confirmRevoke}
      />
    </SettingsSection>
  );
}

/**
 * Settings → Apps → WeldPass, in three tabs (`?tab=`):
 * - Offline copies: whether phones may keep an encrypted offline copy of the
 *   vaults, and the phones that do (ADR PASS-010).
 * - Templates: the workspace's item templates (ADR PASS-012).
 * - Leaked passwords: how many teammates have one, for people who manage
 *   passwords (ADR PASS-014).
 */
export default function WeldPassSettingsPage() {
  const { t } = useI18n();
  const ts = t.settings.weldpass;
  const search = useSearch({ from: '/settings/apps/weldpass' });
  const navigate = useNavigate();
  const { can } = usePermissions();
  const canManage = can('passwords:manage');
  const wanted: SettingsTab = isSettingsTab(search.tab) ? search.tab : DEFAULT_TAB;
  const activeTab = wanted === 'leaks' && !canManage ? DEFAULT_TAB : wanted;

  function setTab(tab: string) {
    void navigate({
      to: '/settings/apps/weldpass',
      search: tab === DEFAULT_TAB ? {} : { tab },
    });
  }

  const tabs: PageTab[] = [
    { id: 'offline', label: ts.tabs.offline, icon: Smartphone },
    { id: 'templates', label: ts.tabs.templates, icon: LayoutTemplate },
    ...(canManage ? [{ id: 'leaks', label: ts.tabs.leaks, icon: ShieldAlert }] : []),
  ];

  return (
    // `min-w-0`: never wider than the settings column, so the tables scroll inside it.
    <div className="min-w-0 space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{ts.title}</h1>
        <p className="text-muted-foreground">{ts.description}</p>
      </div>
      <PageTabs tabs={tabs} activeTab={activeTab} onTabChange={setTab} overflow="dropdown" />
      {activeTab === 'offline' && (
        <div className="space-y-8">
          <OfflineCopySetting />
          <DevicesSection />
        </div>
      )}
      {activeTab === 'templates' && <TemplatesTab />}
      {activeTab === 'leaks' && <LeaksTab />}
    </div>
  );
}
