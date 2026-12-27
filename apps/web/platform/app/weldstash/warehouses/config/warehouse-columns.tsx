import { Badge } from '@weldsuite/ui/components/badge';
import type { WeldstashWarehouse } from '@weldsuite/core-api-client/schemas/weldstash';
import type { ColumnDef } from '@/components/panel-entity-list';
import { NarrowDetails } from '@/app/weldstash/components/narrow-details';
import { getTranslations } from '@/lib/i18n';
import { OdooManagedBadge } from '../../components/odoo-managed-badge';

export function buildWarehouseColumns(): ColumnDef<WeldstashWarehouse>[] {
  const t = getTranslations('weldstash');
  return [
    {
      id: 'name',
      header: t.fields.name,
      width: 'flex-1 min-w-[100px] @[768px]/list:min-w-[180px]',
      render: (w) => (
        <>
          <span className="font-medium truncate block">
            {w.name}
            {w.isDefault && (
              <Badge variant="outline" className="ml-2 align-middle">
                {t.fields.isDefault}
              </Badge>
            )}
            {w.managedByConnectionId && <OdooManagedBadge className="ml-2 align-middle" />}
          </span>
          <NarrowDetails items={[w.code, w.city, w.country]} />
        </>
      ),
    },
    {
      id: 'code',
      header: t.fields.code,
      width: 'w-[120px] shrink-0 hidden @[768px]/list:block',
      render: (w) => <span className="text-muted-foreground">{w.code ?? '—'}</span>,
    },
    {
      id: 'city',
      header: t.fields.city,
      width: 'w-[160px] shrink-0 hidden @[768px]/list:block',
      render: (w) => <span className="text-muted-foreground truncate block">{w.city ?? '—'}</span>,
    },
    {
      id: 'country',
      header: t.fields.country,
      width: 'w-[130px] shrink-0 hidden @[865px]/list:block',
      render: (w) => <span className="text-muted-foreground">{w.country ?? '—'}</span>,
    },
    {
      id: 'contact',
      header: t.fields.contact,
      width: 'w-[170px] shrink-0 hidden @[1050px]/list:block',
      render: (w) => (
        <span className="text-muted-foreground truncate block">{w.contactName ?? '—'}</span>
      ),
    },
    {
      id: 'status',
      header: t.fields.status,
      width: 'w-[90px] shrink-0 @[768px]/list:w-[120px]',
      render: (w) => (
        <Badge variant={w.isActive === false ? 'secondary' : 'default'}>
          {w.isActive === false ? t.status.inactive : t.status.active}
        </Badge>
      ),
    },
  ];
}
