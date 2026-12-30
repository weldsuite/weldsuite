/** Which of the menu's areas a WeldStash address belongs to, for the sidebar's highlight. */
export type StashMenuSection = 'today' | 'shipping' | 'stock' | 'buying' | 'warehouse' | 'analytics' | 'questions' | 'done';

const PAGES: Record<string, StashMenuSection> = {
  shipping: 'shipping',
  rounds: 'shipping',
  packing: 'shipping',
  shipments: 'shipping',
  'pick-lists': 'shipping',
  stock: 'stock',
  products: 'stock',
  counts: 'stock',
  buying: 'buying',
  'purchase-orders': 'buying',
  suppliers: 'buying',
  replenishment: 'buying',
  receive: 'buying',
  warehouse: 'warehouse',
  warehouses: 'warehouse',
  analytics: 'analytics',
  questions: 'questions',
  done: 'done',
};

export function stashMenuSection(pathname: string): StashMenuSection | null {
  const match = /\/weldstash(?:\/([^/?#]*))?/.exec(pathname);
  if (!match) return null;
  return match[1] ? (PAGES[match[1]] ?? null) : 'today';
}
