import type { Regional } from './regional';

export const weldstashAssistant = {
  menu: { buying: 'Aankopen' },
  buying: { offTitle: 'Ik plan je aankopen nog niet' },
  stock: { goToBuying: 'Naar aankopen' },
  receive: { orderList: 'Alle aankooporders' },
  settings: { areas: { buying: 'Over aankoop' } },
} satisfies Regional<'weldstashAssistant'>;
