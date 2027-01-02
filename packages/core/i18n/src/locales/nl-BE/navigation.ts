import type { Regional } from './regional';

export const navigation = {
  purchases: 'Aankoop',
  directDebits: 'Domiciliëring',
  purchaseOrders: 'Aankooporders',
  breadcrumbs: {
    stashPurchaseOrders: 'Aankooporders',
    payroll: 'Loonadministratie',
    schedule: 'Uurrooster',
  },
  moduleSidebar: {
    groups: {
      purchases: 'Aankoop',
    },
    weldstash: {
      purchaseOrders: 'Aankooporders',
    },
    weldhr: {
      me: {
        schedule: 'Uurrooster',
        payroll: 'Loon',
      },
      groups: {
        payroll: 'Loonverwerking',
      },
    },
    weldbooks: {
      billsAndReceipts: 'Aankoopfacturen en kastickets',
      bills: 'Aankoopfacturen',
      reconciliation: 'Afpunten',
      payroll: 'Loonadministratie',
    },
  },
} satisfies Regional<'navigation'>;
