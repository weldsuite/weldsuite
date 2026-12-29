import { useState } from 'react';
import { Building2, Plus, Trash2 } from 'lucide-react';
import { useCan } from '@weldsuite/permissions/react';
import type { VpnDevice, VpnOffice } from '@weldsuite/app-api-client/schemas/vpn';
import { Button } from '@weldsuite/ui/components/button';
import { EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { useMyVpn, useVpnMutations } from '@/hooks/queries/use-vpn-queries';
import { useI18n } from '@/lib/i18n/provider';
import { AddComputerDialog } from './components/add-computer-dialog';
import { DeviceRow } from './components/device-row';
import { OnlineBadge } from './components/online-badge';
import { RemoveDeviceDialog } from './components/remove-device-dialog';
import { MyVpnSkeleton } from './skeletons';

function OfficeRow({ office }: Readonly<{ office: VpnOffice }>) {
  const { t } = useI18n();
  const texts = t.weldvpn.mine;
  return (
    <li className="flex items-start gap-3 py-2.5">
      <Building2 className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{office.name}</p>
        {office.direct ? (
          <>
            <p className="font-mono text-xs">{office.addresses}</p>
            <p className="text-xs text-muted-foreground">{texts.same.replace('{addresses}', office.secondAddresses)}</p>
          </>
        ) : (
          <>
            <p className="font-mono text-xs">{office.secondAddresses}</p>
            <p className="text-xs text-muted-foreground">{texts.second.replace('{addresses}', office.addresses).replace('{second}', office.secondAddresses)}</p>
          </>
        )}
      </div>
      <OnlineBadge online={office.online} />
    </li>
  );
}

/** The offices the person may reach, and the computers they reach them from. */
export default function MyVpnPage() {
  const { t } = useI18n();
  const texts = t.weldvpn.mine;
  const canConnect = useCan('vpn:connect');
  const mine = useMyVpn();
  const { removeMyDevice } = useVpnMutations();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<VpnDevice | null>(null);

  if (mine.isPending) return <MyVpnSkeleton />;
  if (!mine.data) return <ErrorState message={t.weldvpn.errors.load} onRetry={() => void mine.refetch()} retryLabel={t.common.actions.retry} className="py-16" />;
  const { offices, devices } = mine.data;

  return (
    <DashboardPage
      title={texts.title}
      description={texts.description}
      actions={
        canConnect && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden />
            {texts.add}
          </Button>
        )
      }
    >
      <SectionCard title={texts.offices}>
        {offices.length === 0 ? (
          <EmptyText>{texts.noOffices}</EmptyText>
        ) : (
          <ul className="divide-y">
            {offices.map((office) => (
              <OfficeRow key={office.id} office={office} />
            ))}
          </ul>
        )}
      </SectionCard>
      <SectionCard title={texts.devices} description={devices.length > 0 ? texts.devicesHint : undefined}>
        {devices.length === 0 ? (
          <EmptyText>{texts.noDevices}</EmptyText>
        ) : (
          <ul className="divide-y">
            {devices.map((device) => (
              <DeviceRow
                key={device.id}
                device={device}
                action={
                  canConnect && (
                    <Button variant="ghost" size="icon-sm" aria-label={`${t.weldvpn.devices.remove}: ${device.name}`} onClick={() => setRemoving(device)}>
                      <Trash2 aria-hidden />
                    </Button>
                  )
                }
              />
            ))}
          </ul>
        )}
      </SectionCard>
      {adding && <AddComputerDialog onClose={() => setAdding(false)} />}
      <RemoveDeviceDialog device={removing} remove={removeMyDevice} onClose={() => setRemoving(null)} />
    </DashboardPage>
  );
}
