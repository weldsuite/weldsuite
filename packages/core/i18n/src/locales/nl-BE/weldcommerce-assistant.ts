import type { Regional } from './regional';

export const weldcommerceAssistant = {
  products: { reasons: { no_cost: { one: '{count} heeft geen aankoopprijs', other: '{count} hebben geen aankoopprijs' } } },
  offers: { noCost: 'Geen aankoopprijs bekend' },
  analytics: { findings: { no_costs: 'Ik kan niet zeggen wat je overhoudt: je producten hebben geen aankoopprijs.' } },
} satisfies Regional<'weldcommerceAssistant'>;
