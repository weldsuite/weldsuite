/**
 * The tabs that tie an area's screens together: the new ones and the record
 * screens that keep their own URLs (products, suppliers, purchase orders, …).
 */
import type { ComponentType, ReactNode } from 'react';
import { usePermissions } from '@weldsuite/permissions/react';
import { PageTabs, type PageTab } from '@weldsuite/ui/components/page-tabs';
import { isFeatureAvailable } from '@/lib/edition';
import { useI18n } from '@/lib/i18n/provider';
import { Link } from '@/lib/router';

export type StashGroup = 'shipping' | 'stock' | 'buying' | 'warehouse';

export type StashTabId =
  | 'toPick'
  | 'toPack'
  | 'sent'
  | 'pickLists'
  | 'needsFirst'
  | 'all'
  | 'counts'
  | 'products'
  | 'perLocation'
  | 'toOrder'
  | 'onItsWay'
  | 'suppliers'
  | 'suggestions'
  | 'map'
  | 'bins'
  | 'warehouses';

interface TabDef {
  id: StashTabId;
  href: string;
  permission: string;
  available?: () => boolean;
}

export const STASH_TABS: Record<StashGroup, readonly TabDef[]> = {
  shipping: [
    { id: 'toPick', href: '/weldstash/shipping', permission: 'picklists:read' },
    { id: 'toPack', href: '/weldstash/packing', permission: 'picklists:read' },
    { id: 'sent', href: '/weldstash/shipments', permission: 'weldstash:parcels:read', available: () => isFeatureAvailable('stash-shipping') },
    { id: 'pickLists', href: '/weldstash/pick-lists', permission: 'picklists:read' },
  ],
  stock: [
    { id: 'needsFirst', href: '/weldstash/stock', permission: 'inventory:read' },
    { id: 'all', href: '/weldstash/stock?view=all', permission: 'inventory:read' },
    { id: 'counts', href: '/weldstash/counts', permission: 'inventory:read' },
    { id: 'products', href: '/weldstash/products', permission: 'products:read' },
    { id: 'perLocation', href: '/weldstash/stock?view=bins', permission: 'inventory:read' },
  ],
  buying: [
    { id: 'toOrder', href: '/weldstash/buying', permission: 'purchase_orders:read' },
    { id: 'onItsWay', href: '/weldstash/purchase-orders', permission: 'purchase_orders:read' },
    { id: 'suppliers', href: '/weldstash/suppliers', permission: 'suppliers:read' },
    { id: 'suggestions', href: '/weldstash/replenishment', permission: 'inventory:read', available: () => isFeatureAvailable('stash-replenishment') },
  ],
  warehouse: [
    { id: 'map', href: '/weldstash/warehouse', permission: 'warehouses:read' },
    { id: 'bins', href: '/weldstash/warehouse?view=bins', permission: 'warehouses:read' },
    { id: 'warehouses', href: '/weldstash/warehouses', permission: 'warehouses:read' },
  ],
};

export function StashTabs({
  group,
  active,
  counts = {},
  actions,
}: Readonly<{
  group: StashGroup;
  active: StashTabId;
  counts?: Partial<Record<StashTabId, number>>;
  actions?: ReactNode;
}>) {
  const copy = useI18n().t.weldstashAssistant.tabs;
  const { can } = usePermissions();
  const tabs: PageTab[] = STASH_TABS[group]
    .filter((tab) => can(tab.permission) && (tab.available?.() ?? true))
    .map((tab) => ({ id: tab.id, label: copy[tab.id], href: tab.href, count: counts[tab.id] }));
  return (
    <nav aria-label={copy.label} className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
      <PageTabs className="min-w-0 flex-1" tabs={tabs} activeTab={active} linkComponent={Link} />
      {actions ? <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div> : null}
    </nav>
  );
}

/** A record screen under its area's tabs, for the route files of screens that keep their URLs. */
export function StashSection({ group, active, children }: Readonly<{ group: StashGroup; active: StashTabId; children: ReactNode }>) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <StashTabs group={group} active={active} />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

/** The same, as a route's component. */
export function inStashSection(Page: ComponentType, group: StashGroup, active: StashTabId) {
  return function StashSectionPage() {
    return (
      <StashSection group={group} active={active}>
        <Page />
      </StashSection>
    );
  };
}
