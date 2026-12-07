/** Spanish text the server writes for billing. See `../en/server-billing.ts`. */
export const serverStrings = {
  date: '{d} de {month} de {y}',
  inboxes: 'Bandejas de WeldReach',
  inboxRestOfMonth: 'Bandeja de WeldReach, resto del mes',
  plan: {
    description: '{plan}, {seats}, {cycle}',
    seats: {
      one: '{count} puesto',
      other: '{count} puestos',
    },
    cycle: {
      monthly: 'mensual',
      yearly: 'anual',
    },
  },
  proration: {
    seatChange: '{plan}: de {from} a {to} puestos, resto del período',
    upgrade: 'Cambio a {plan} ({seats} puestos), resto del período',
  },
  invoiceNote: 'Pagado con Mollie ({payment}). Espacio de trabajo: {workspace}.',
  storefrontFees: {
    line: 'Comisiones por transacción de la tienda online',
    lineLessReturned: 'Comisiones por transacción de la tienda online, menos {returned} devueltos por reembolsos',
  },
};
