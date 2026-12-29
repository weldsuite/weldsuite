/** Spanish text the server writes for billing. See `../en/server-billing.ts`. */
export const serverStrings = {
  date: '{d} de {month} de {y}',
  inboxes: 'Bandejas de WeldReach',
  inboxRestOfMonth: 'Bandeja de WeldReach, resto del mes',
  phoneNumber: 'Número de teléfono {number}',
  phoneNumberRestOfMonth: 'Número de teléfono {number}, resto del mes',
  /** The text message with the code that proves a phone. Only letters of the GSM alphabet: any other makes it cost more. It starts with the code. */
  freeCode: '{code} es tu clave de WeldSuite. Vale durante 10 minutos.',
  phoneNumberSetup: 'Número de teléfono {number}, alta única',
  domain: {
    registration: 'Registro de dominio: {domain} (1 año)',
    renewal: 'Renovación de dominio: {domain} (1 año)',
    renewalNeeded: {
      title: 'Renueva {domain} antes del {date}',
      noPaymentMethod:
        'La renovación automática no pudo cobrar {domain}: no hay ningún método de pago guardado. Renuévalo ahora desde WeldHost para que no caduque el {date}.',
      refused:
        'El cobro de la renovación de {domain} no se ha completado. Revisa el método de pago en Facturación y renuévalo desde WeldHost antes del {date}.',
    },
    /** The in-app warning that a connected host name's certificate isn't renewing. */
    certificate: {
      failingTitle: 'El certificado SSL de {host} no se renueva',
      failing:
        'El certificado SSL gratuito de {host} caduca el {date} y WeldSuite no puede renovarlo. Comprueba que su DNS siga apuntando a WeldSuite; la renovación se vuelve a intentar sola.',
      expiredTitle: 'El certificado SSL de {host} ha caducado',
      expired:
        'Quienes visitan {host} ven ahora un aviso de seguridad: su certificado SSL caducó el {date} y WeldSuite no puede renovarlo. Comprueba que su DNS siga apuntando a WeldSuite; después se emite solo un certificado nuevo.',
    },
  },
  plan: {
    description: '{plan}, {seats}, {cycle}',
    flatDescription: '{plan}, {cycle}',
    seats: {
      one: '{count} puesto',
      other: '{count} puestos',
    },
    cycle: {
      monthly: 'mensual',
      yearly: 'anual',
    },
  },
  trialCredit: 'Ya pagado al empezar la prueba',
  proration: {
    seatChange: '{plan}: de {from} a {to} puestos, resto del período',
    upgrade: 'Cambio a {plan} ({seats} puestos), resto del período',
    flatUpgrade: 'Cambio a {plan}, resto del período',
  },
  extras: {
    member: 'Miembro adicional',
    storage100: '100 GB de almacenamiento adicional',
    storage500: '500 GB de almacenamiento adicional',
    several: '{count} × {extra}',
    restOfMonth: '{extra}, resto del mes',
  },
  invoiceNote: 'Pagado con Mollie ({payment}). Espacio de trabajo: {workspace}.',
  storefrontFees: {
    line: 'Comisiones por transacción de la tienda online',
    lineLessReturned: 'Comisiones por transacción de la tienda online, menos {returned} devueltos por reembolsos',
  },
};
