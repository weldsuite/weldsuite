import { useState } from 'react';
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { ManagedVpnOffice, VpnDevice } from '@weldsuite/app-api-client/schemas/vpn';
import { Badge } from '@weldsuite/ui/components/badge';
import { Button } from '@weldsuite/ui/components/button';
import { ConfirmDialog } from '@weldsuite/ui/components/confirm-dialog';
import { EmptyState, EmptyText } from '@weldsuite/ui/components/empty-state';
import { ErrorState } from '@weldsuite/ui/components/error-banner';
import { DashboardPage } from '@weldsuite/ui/components/page-layout';
import { SectionCard } from '@weldsuite/ui/components/section-card';
import { useVpnMutations, useVpnOffices } from '@/hooks/queries/use-vpn-queries';
import { useI18n } from '@/lib/i18n/provider';
import { AddComputerDialog } from '../components/add-computer-dialog';
import { DeviceRow } from '../components/device-row';
import { OfficeDialog } from '../components/office-dialog';
import { OnlineBadge } from '../components/online-badge';
import { RemoveDeviceDialog } from '../components/remove-device-dialog';
import { useMemberNames } from '../lib/use-member-names';
import { VpnOfficesSkeleton } from '../skeletons';

interface OfficeCardProps {
  office: ManagedVpnOffice;
  onEdit: () => void;
  onRemove: () => void;
  onAddGateway: () => void;
  onRemoveGateway: (device: VpnDevice) => void;
}

function OfficeCard({ office, onEdit, onRemove, onAddGateway, onRemoveGateway }: Readonly<OfficeCardProps>) {
  const { t } = useI18n();
  const texts = t.weldvpn.offices;
  const nameOf = useMemberNames();
  return (
    <SectionCard
      title={
        <span className="flex items-center gap-2">
          {office.name}
          <OnlineBadge online={office.online} />
        </span>
      }
      action={
        <div className="flex gap-1">
          <Button variant="ghost" size="icon-sm" aria-label={`${texts.edit}: ${office.name}`} onClick={onEdit}>
            <Pencil aria-hidden />
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={`${texts.remove}: ${office.name}`} onClick={onRemove}>
            <Trash2 aria-hidden />
          </Button>
        </div>
      }
      contentClassName="space-y-5"
    >
      <dl className="grid gap-4 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-xs text-muted-foreground">{texts.addresses}</dt>
          <dd className="font-mono">{office.addresses}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{texts.second}</dt>
          <dd className="font-mono">{office.secondAddresses}</dd>
        </div>
      </dl>
      <div>
        <h3 className="text-xs text-muted-foreground">{texts.people}</h3>
        {office.people.length === 0 ? (
          <EmptyText className="text-left">{texts.nobody}</EmptyText>
        ) : (
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {office.people.map((person) => (
              <li key={person}>
                <Badge variant="secondary">{nameOf(person)}</Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs text-muted-foreground">{texts.gateways}</h3>
          <Button variant="outline" size="sm" onClick={onAddGateway}>
            <Plus aria-hidden />
            {texts.addGateway}
          </Button>
        </div>
        {office.gateways.length === 0 ? (
          <EmptyText className="text-left">{texts.noGateway}</EmptyText>
        ) : (
          <ul className="divide-y">
            {office.gateways.map((gateway) => (
              <DeviceRow
                key={gateway.id}
                device={gateway}
                action={
                  <Button variant="ghost" size="icon-sm" aria-label={`${t.weldvpn.devices.remove}: ${gateway.name}`} onClick={() => onRemoveGateway(gateway)}>
                    <Trash2 aria-hidden />
                  </Button>
                }
              />
            ))}
          </ul>
        )}
      </div>
    </SectionCard>
  );
}

type Open = { dialog: 'add' } | { dialog: 'edit' | 'remove' | 'gateway'; office: ManagedVpnOffice } | null;

/** The offices people can reach (`vpn:manage`). */
export default function VpnOfficesPage() {
  const { t } = useI18n();
  const texts = t.weldvpn.offices;
  const offices = useVpnOffices();
  const { removeOffice, removeDevice } = useVpnMutations();
  const [open, setOpen] = useState<Open>(null);
  const [removing, setRemoving] = useState<VpnDevice | null>(null);
  const close = () => setOpen(null);

  if (offices.isPending) return <VpnOfficesSkeleton />;
  if (!offices.data) return <ErrorState message={t.weldvpn.errors.load} onRetry={() => void offices.refetch()} retryLabel={t.common.actions.retry} className="py-16" />;

  const add = (
    <Button size="sm" onClick={() => setOpen({ dialog: 'add' })}>
      <Plus aria-hidden />
      {texts.add}
    </Button>
  );
  const leaving = open?.dialog === 'remove' ? open.office : null;

  return (
    <DashboardPage title={texts.title} description={texts.description} actions={offices.data.length > 0 && add}>
      {offices.data.length === 0 && <EmptyState icon={Building2} {...texts.empty} action={add} />}
      {offices.data.map((office) => (
        <OfficeCard
          key={office.id}
          office={office}
          onEdit={() => setOpen({ dialog: 'edit', office })}
          onRemove={() => setOpen({ dialog: 'remove', office })}
          onAddGateway={() => setOpen({ dialog: 'gateway', office })}
          onRemoveGateway={setRemoving}
        />
      ))}
      {/* A new office needs a gateway next. */}
      {open?.dialog === 'add' && <OfficeDialog onClose={close} onCreated={(office) => setOpen({ dialog: 'gateway', office })} />}
      {open?.dialog === 'edit' && <OfficeDialog office={open.office} onClose={close} />}
      {open?.dialog === 'gateway' && <AddComputerDialog office={open.office.name} onClose={close} />}
      <ConfirmDialog
        open={!!leaving}
        onOpenChange={(next) => !next && close()}
        title={texts.removeTitle.replace('{name}', leaving?.name ?? '')}
        description={texts.removeText}
        confirmLabel={texts.remove}
        variant="destructive"
        loading={removeOffice.isPending}
        onConfirm={() => {
          if (leaving) removeOffice.mutate(leaving.id, { onSuccess: close, onError: () => toast.error(t.weldvpn.errors.save) });
        }}
      />
      <RemoveDeviceDialog device={removing} remove={removeDevice} onClose={() => setRemoving(null)} />
    </DashboardPage>
  );
}
