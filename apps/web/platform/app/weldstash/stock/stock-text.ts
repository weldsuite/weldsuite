/** What the assistant says it does about a product. */
import type { StockRow } from '@weldsuite/app-api-client/schemas/stash-assistant';
import { fill } from '@/components/weldagent/visuals/fill';
import type { TranslationsType } from '@/lib/i18n/types';
import type { StashFormat } from '../assistant/format';

type Copy = TranslationsType['weldstashAssistant']['stock'];

export function stateText(row: StockRow, copy: Copy, format: StashFormat): string {
  const state = copy.state;
  const count = row.quantity === null ? null : format.number(row.quantity);
  const date = row.date === null ? null : format.day(row.date);
  switch (row.state) {
    case 'order_now':
      return count === null ? state.order_now_none : fill(state.order_now, { count });
    case 'on_its_way':
      return count === null || date === null ? state.on_its_way_none : fill(state.on_its_way, { count, date });
    case 'expires':
      return count === null || date === null ? state.watch : fill(state.expires, { count, date });
    default:
      return state[row.state];
  }
}

export function stockKey(item: StockRow['item']): string {
  return `${item.productId}:${item.variantId}`;
}
