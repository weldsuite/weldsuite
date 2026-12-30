/** WeldCommerce's menu with how many orders wait, next to Orders. */
import { useCan } from '@weldsuite/permissions/react';
import type { MenuGroupProps } from '@/components/app-sidebar-layout';
import { useOrderNowCounts } from '@/hooks/queries/use-commerce-assistant-queries';
import { getLocale } from '@/lib/i18n';
import { plural } from '@/lib/i18n/plural';
import { useI18n } from '@/lib/i18n/provider';

export function useCommerceSidebarItems(enabled: boolean) {
  const { t } = useI18n();
  const canRead = useCan('orders:read');
  const counts = useOrderNowCounts(enabled && canRead);
  const waiting = enabled ? (counts.data?.waiting ?? 0) : 0;
  return {
    adjust: (groups: MenuGroupProps[]): MenuGroupProps[] =>
      waiting === 0
        ? groups
        : groups.map((group) => ({
            ...group,
            items: group.items.map((item) =>
              item.href === '/weldcommerce/orders'
                ? { ...item, badge: waiting > 99 ? '99+' : String(waiting), badgeLabel: plural(waiting, t.weldcommerceAssistant.menu.waiting, getLocale()) }
                : item,
            ),
          })),
  };
}
