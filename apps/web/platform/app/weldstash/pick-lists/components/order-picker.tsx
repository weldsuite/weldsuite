import { useCallback, useState } from 'react';
import { Autocomplete, type AutocompleteOption } from '@weldsuite/ui/components/autocomplete';
import { InlineError } from '@weldsuite/ui/components/error-banner';
import type { ListResponse } from '@weldsuite/core-api-client/types';
import { buildQueryString } from '@weldsuite/core-api-client/types';
import { useAppApiClient } from '@/lib/api/use-app-api';
import type { OrderSummary } from '@/hooks/queries/use-commerce-orders-queries';
import { getTranslations } from '@/lib/i18n';
import { isOrderPickable, PICKABLE_FULFILLMENT } from '../lib/order-pick';

interface OrderPickerProps {
  value: string;
  onChange: (orderId: string) => void;
  id?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
}

function toOption(order: OrderSummary): AutocompleteOption {
  return {
    value: order.id,
    label: order.orderNumber,
    description: order.companyName || order.customerName || order.customerEmail || undefined,
  };
}

/** A server-searched list of the WeldCommerce orders that still have something to pick. */
export function OrderPicker({ value, onChange, ...control }: Readonly<OrderPickerProps>) {
  const t = getTranslations('common').weldstash.pickLists;
  const { getClient } = useAppApiClient();
  const [options, setOptions] = useState<AutocompleteOption[]>([]);
  const [selected, setSelected] = useState<AutocompleteOption>();
  const [failed, setFailed] = useState(false);

  const search = useCallback(
    async (term: string) => {
      try {
        const client = await getClient();
        // The list filters on one fulfillment status at a time.
        const pages = await Promise.all(
          PICKABLE_FULFILLMENT.map((fulfillmentStatus) =>
            client.get<ListResponse<OrderSummary>>(
              `/orders${buildQueryString({ fulfillmentStatus, search: term.trim() || undefined, limit: 20 })}`,
            ),
          ),
        );
        const found = pages
          .flatMap((page) => page.data)
          .filter(isOrderPickable)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map(toOption);
        setFailed(false);
        setOptions(found);
        return found;
      } catch {
        setFailed(true);
        return [];
      }
    },
    [getClient],
  );

  return (
    <>
      <Autocomplete
        {...control}
        value={value}
        onValueChange={(next) => {
          setSelected(options.find((option) => option.value === next));
          onChange(next);
        }}
        onSearch={search}
        minSearchLength={0}
        selectedOption={selected}
        placeholder={t.orderPlaceholder}
        searchPlaceholder={t.orderSearch}
        emptyText={t.noOrders}
      />
      {failed && <InlineError>{t.ordersLoadFailed}</InlineError>}
    </>
  );
}
