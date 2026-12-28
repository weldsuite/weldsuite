import { useMemo, useState } from 'react';
import { MonitorSmartphone, Trash2 } from 'lucide-react';
import type { VpnDevice } from '@weldsuite/app-api-client/schemas/vpn';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyState } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { ListTable, type ListTableColumn } from '@weldsuite/ui/components/list-table';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { useVpnDevices, useVpnMutations, useVpnOffices } from '@/hooks/queries/use-vpn-queries';
import { useI18n } from '@/lib/i18n/provider';
import { OnlineBadge } from '../components/online-badge';
import { RemoveDeviceDialog } from '../components/remove-device-dialog';
import { useMemberNames } from '../lib/use-member-names';
import { VpnDevicesSkeleton } from '../skeletons';

const nameCell = (device: VpnDevice) => <span className="truncate font-medium">{device.name}</span>;
const statusCell = (device: VpnDevice) => <OnlineBadge online={device.online} />;

/** Every device in the workspace, gateways included (`vpn:manage`). */
export default function VpnDevicesPage() {
  const { t } = useI18n();
  const texts = t.weldvpn.devices;
  const devices = useVpnDevices();
  const offices = useVpnOffices();
  const nameOf = useMemberNames();
  const { removeDevice } = useVpnMutations();
  const [removing, setRemoving] = useState<VpnDevice | null>(null);

  const officeNames = useMemo(() => new Map((offices.data ?? []).map((office) => [office.id, office.name])), [offices.data]);
  const columns = useMemo<ListTableColumn<VpnDevice>[]>(
    () => [
      { id: 'name', header: texts.name, cell: nameCell },
      {
        id: 'owner',
        header: texts.owner,
        cell: (device) => {
          if (device.officeId) return texts.gatewayOf.replace('{office}', officeNames.get(device.officeId) ?? '…');
          return device.userId ? nameOf(device.userId) : texts.unknown;
        },
      },
      { id: 'system', header: texts.system, className: 'max-md:hidden', accessor: (device) => device.system },
      { id: 'status', header: texts.status, width: 'w-[90px]', cell: statusCell },
    ],
    [texts, officeNames, nameOf],
  );

  if (devices.isPending) return <VpnDevicesSkeleton />;
  if (!devices.data) return <ErrorState message={t.weldvpn.errors.load} onRetry={() => void devices.refetch()} retryLabel={t.common.actions.retry} className="py-16" />;

  return (
    <DashboardPage title={texts.title} description={texts.description}>
      {devices.data.length === 0 ? (
        <EmptyState icon={MonitorSmartphone} {...texts.empty} />
      ) : (
        <ListTable
          columns={columns}
          data={devices.data}
          rowKey={(device) => device.id}
          actionsRenderer={(device) => (
            <Button variant="ghost" size="icon-sm" aria-label={`${texts.remove}: ${device.name}`} onClick={() => setRemoving(device)}>
              <Trash2 aria-hidden />
            </Button>
          )}
        />
      )}
      <RemoveDeviceDialog device={removing} remove={removeDevice} onClose={() => setRemoving(null)} />
    </DashboardPage>
  );
}
