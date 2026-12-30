/** Spanish text the server writes for books. See `../en/server-books.ts`. */
export const serverStrings = {
  /** A recurring invoice set to send itself that was not sent: why, and the daily run's in-app notice. */
  recurring: {
    send: {
      autoFinalizeOff: "No se puede enviar: la factura no está finalizada (activa la finalización automática).",
      finalizeFailed: "No se puede enviar: la factura no está finalizada ({error})",
      notFinalized: "No se puede enviar: la factura no está finalizada.",
      noAddress: "No se puede enviar: el contacto no tiene dirección de correo electrónico.",
      invalidAddress: "No se puede enviar: la dirección de correo electrónico del contacto no es válida.",
      mailNotSetUp: "No se puede enviar: el correo electrónico no está configurado en este servidor.",
      linkNotSetUp: "No se puede enviar: el enlace público del documento no está configurado (PAY_PORTAL_PUBLIC_URL y una clave de firma).",
      mailRefused: "El servidor de correo rechazó el mensaje.",
      notMarkedSent: "El correo se envió, pero la factura no se pudo marcar como enviada: {error}",
      failed: "No se pudo enviar el correo: {error}"
    },
    notice: {
      title: "La factura {number} no se envió",
      body: "La factura recurrente generó la factura {number}, pero no se pudo enviar por correo electrónico al cliente. {reason}"
    }
  },
  /** What the project's manager is told about an installment that is due ("ready" or "waiting"). */
  secondPerson: {
    someone: "Un compañero",
    ask: {
      title: "{person} pide tu sí",
      body: "{amount} a {supplier}. Se paga cuando tú también lo apruebes."
    },
    approved: {
      title: "{person} dijo que sí",
      body: "{amount} a {supplier} ya puede ir al banco."
    }
  },
  /** E-invoices over Peppol: a delivery that failed, and the page made of one that came without a PDF. */
  peppol: {
    failed: {
      title: "La factura electrónica {number} no llegó",
      body: "La factura {number} no se pudo entregar por Peppol. {reason}"
    },
    /** Why it was not delivered, when WeldSuite knows; otherwise the access point's own text. */
    reason: {
      unconfirmed: "El punto de acceso no confirmó la entrega.",
      refused: "El proveedor del cliente no la aceptó.",
      left: "Tu empresa se dio de baja en Peppol antes de enviarla.",
      unregistered: "Tu empresa no está registrada en Peppol.",
      invalid: "El emisor o el destinatario no tiene un ID de Peppol válido.",
      file_missing: "La factura electrónica guardada ya no existe."
    },
    notFetched: "Ha llegado una factura electrónica por Peppol, pero no se pudo descargar. Pide al emisor que la envíe de nuevo o por correo electrónico. Referencia: {reference}",
    otherTotal: "El total de la factura electrónica es {sent}, pero estas líneas suman {bill}. Revisa el IVA antes de aprobarla.",
    page: {
      invoice: "Factura",
      creditNote: "Nota de crédito",
      date: "Fecha",
      due: "Vencimiento",
      description: "Descripción",
      quantity: "Cantidad",
      unitPrice: "Precio",
      tax: "IVA",
      amount: "Importe",
      subtotal: "Subtotal",
      total: "Total",
      notes: "Notas",
      payment: "Pago",
      from: "De",
      to: "Para"
    }
  },
  installments: {
    ready: {
      title: "Borrador de factura listo: {name}",
      body: "El plazo {name} de {project} ha vencido. Revisa el borrador de la factura y envíalo."
    },
    waiting: {
      title: "El plazo {name} aún no se puede facturar",
      body: "Ha vencido para {project}, pero no hay borrador de factura. {reason}"
    },
    blocked: {
      noCustomer: "Indica primero el cliente del proyecto.",
      notBillable: "El proyecto no es facturable.",
      noPrice: "Indica primero el precio del proyecto.",
      noEntity: "Su entidad jurídica ya no existe."
    }
  },
  statement: {
    title: 'Extracto de partidas abiertas',
    invoice: 'Factura',
    creditNote: 'Factura rectificativa',
    document: 'Documento',
    date: 'Fecha',
    dueDate: 'Fecha de vencimiento',
    amount: 'Importe',
    balance: 'Pendiente',
    total: 'Total pendiente',
    from: 'De',
    to: 'Para',
    nothingOpen: 'No hay nada pendiente.',
    vatNumber: 'Número de IVA',
  },
  document: {
    description: 'Descripción',
    quantity: 'Cant.',
    unitPrice: 'Precio',
    tax: 'IVA',
    amount: 'Importe',
    subtotal: 'Subtotal',
    total: 'Total',
    paid: 'Pagado',
    balanceDue: 'Pendiente de pago',
    notes: 'Notas',
    payment: 'Pago',
    from: 'De',
    to: 'Para',
    invoice: 'Factura',
    creditNote: 'Factura rectificativa',
    quote: 'Presupuesto',
    issueDate: 'Fecha',
    dueDate: 'Fecha de vencimiento',
    validUntil: 'Válido hasta',
    reference: 'Referencia',
    vat: 'Número de IVA',
    registration: 'Número de registro',
    payTo: 'Transfiere el importe al IBAN',
    payRef: 'indicando',
    scanToPay: 'Escanea para pagar con la aplicación de tu banco',
    payOnline: 'Paga en línea:',
    termsDays: 'Pago en un plazo de {days} días',
  },
  delivery: {
    openInvoices: 'Facturas abiertas:',
  },
  currency: {
    INR: 'Rupia india',
    BRL: 'Real brasileño',
  },
  email: {
    invoice: {
      subject: 'Factura {number} de {companyName}',
      body: 'Hola, {customerName}:\n\nAdjuntamos la factura {number} de {companyName} por importe de {amount}. Te rogamos que la pagues antes del {dueDate}.\n\nPuedes ver y pagar la factura en {link}.\n\nUn saludo,\n{companyName}',
    },
    creditNote: {
      subject: 'Factura rectificativa {number} de {companyName}',
      body: 'Hola, {customerName}:\n\nAdjuntamos la factura rectificativa {number} de {companyName} por importe de {amount}.\n\nPuedes verla en {link}.\n\nUn saludo,\n{companyName}',
    },
    quote: {
      subject: 'Presupuesto {number} de {companyName}',
      body: 'Hola, {customerName}:\n\nAdjuntamos el presupuesto {number} de {companyName} por importe de {amount}. El presupuesto es válido hasta el {dueDate}.\n\nPuedes verlo y aceptarlo en {link}.\n\nUn saludo,\n{companyName}',
    },
    reminder1: {
      subject: 'Recordatorio: factura {number}',
      body: 'Hola, {customerName}:\n\nSegún nuestros registros, la factura {number} por importe de {amount} aún no se ha pagado. Su vencimiento era el {dueDate}. Es posible que el pago se haya pasado por alto.\n\nPuedes ver y pagar la factura en {link}.\n\nUn saludo,\n{companyName}',
    },
    reminder2: {
      subject: 'Segundo recordatorio: factura {number}',
      body: 'Hola, {customerName}:\n\nA pesar de nuestro recordatorio anterior, todavía no hemos recibido el pago de la factura {number} por importe de {amount} (vencimiento: {dueDate}). Te rogamos que la pagues lo antes posible.\n\nPuedes pagar en {link}.\n\nUn saludo,\n{companyName}',
    },
    reminder3: {
      subject: 'Aviso final: factura {number}',
      body: 'Hola, {customerName}:\n\nLa factura {number} por importe de {amount} (vencimiento: {dueDate}) sigue sin pagarse a pesar de nuestros recordatorios. Este es nuestro aviso final.\n\nTe rogamos que pagues el importe en un plazo de 14 días en {link}.\n\nUn saludo,\n{companyName}',
    },
    statutoryNotice: {
      subject: 'Aviso final (requerimiento de 14 días): factura {number}',
      body: 'Hola, {customerName}:\n\nLa factura {number} por importe de {amount} (vencimiento: {dueDate}) sigue sin pagarse a pesar de nuestros recordatorios.\n\nTe rogamos que pagues el importe pendiente de {totalClaim} en un plazo de {noticeDays} días desde la recepción de esta carta en {link}. De lo contrario, tendremos derecho a cobrar los gastos de cobro extrajudicial, por importe de {collectionCosts}, y los intereses legales.\n\nUn saludo,\n{companyName}',
    },
    statutoryClaim: {
      subject: 'Reclamación con gastos de cobro incluidos: factura {number}',
      body: 'Hola, {customerName}:\n\nLa factura {number} por importe de {amount} (vencimiento: {dueDate}) sigue sin pagarse. Por ello, cobramos gastos de cobro extrajudicial por importe de {collectionCosts} e intereses legales por importe de {interest}.\n\nTe rogamos que pagues de inmediato un total de {totalClaim} en {link}.\n\nUn saludo,\n{companyName}',
    },
  },
  reports: {
    msg: {
      Income: 'Ingresos',
      'Total income': 'Total de ingresos',
      'Cost of goods sold': 'Coste de ventas',
      'Total cost of goods sold': 'Total del coste de ventas',
      'Gross profit': 'Beneficio bruto',
      Expenses: 'Gastos',
      'Total expenses': 'Total de gastos',
      'Net operating income': 'Resultado de explotación',
      'Other income': 'Otros ingresos',
      'Total other income': 'Total de otros ingresos',
      'Other expenses': 'Otros gastos',
      'Total other expenses': 'Total de otros gastos',
      'Net other income': 'Resultado de otros ingresos y gastos',
      'Net income': 'Resultado neto',
      'Profit and loss': 'Pérdidas y ganancias',
      Assets: 'Activos',
      'Total assets': 'Total de activos',
      Liabilities: 'Pasivos',
      'Total liabilities': 'Total de pasivos',
      Equity: 'Patrimonio',
      'Total equity': 'Total del patrimonio',
      'Total liabilities and equity': 'Total de pasivos y patrimonio',
      'Balance sheet': 'Balance de situación',
      Debit: 'Debe',
      Credit: 'Haber',
      Total: 'Total',
      'Trial balance': 'Balance de comprobación',
      Date: 'Fecha',
      Entry: 'Asiento',
      Balance: 'Saldo',
      'Opening balance': 'Saldo inicial',
      'Closing balance': 'Saldo final',
      'Only the lines of the requested page are listed.': 'Solo se muestran las líneas de la página solicitada.',
      'Operating activities': 'Actividades de explotación',
      'Investing activities': 'Actividades de inversión',
      'Financing activities': 'Actividades de financiación',
      'Customer receipts': 'Cobros de clientes',
      'Supplier payments': 'Pagos a proveedores',
      'Operating expenses paid': 'Gastos de explotación pagados',
      Taxes: 'Impuestos',
      Payroll: 'Nóminas',
      'Other operating': 'Otras de explotación',
      'Fixed assets': 'Inmovilizado',
      Loans: 'Préstamos',
      'Opening cash balance': 'Saldo de efectivo inicial',
      'Net change in cash': 'Variación neta del efectivo',
      'Closing cash balance': 'Saldo de efectivo final',
      'By month': 'Por mes',
      'Cash flow': 'Flujo de caja',
      Inflows: 'Entradas',
      Outflows: 'Salidas',
      Net: 'Neto',
      'Movements on the cash and bank accounts of the ledger, grouped by what the other side of each entry says the money was for.': 'Movimientos de las cuentas de caja y bancos del libro mayor, agrupados según lo que indica la otra parte de cada asiento sobre el motivo del dinero.',
      'Revenue by customer': 'Ingresos por cliente',
      Revenue: 'Ingresos',
      'Expenses by category': 'Gastos por categoría',
      Expense: 'Gasto',
      Current: 'Corriente',
      'Aged receivables': 'Antigüedad de cuentas por cobrar',
      'Aged payables': 'Antigüedad de cuentas por pagar',
      Change: 'Variación',
      'Change %': 'Variación %',
      Code: 'Código',
      Name: 'Nombre',
      Cash: 'Caja',
      Accrual: 'Devengo',
      operating: 'explotación',
      investing: 'inversión',
      financing: 'financiación',
      'Basis: {0}': 'Base: {0}',
      'Amounts in {0}': 'Importes en {0}',
      'Period: {0} to {1}': 'Período: del {0} al {1}',
      'As of {0}': 'A fecha de {0}',
      '{0} days': '{0} días',
      'Assets and liabilities plus equity differ by {0}.': 'Los activos y los pasivos más el patrimonio difieren en {0}.',
      'General ledger: {0} {1}': 'Libro mayor: {0} {1}',
      'Net cash from {0} activities': 'Efectivo neto de las actividades de {0}',
      'Open documents as of {0}.': 'Documentos abiertos a fecha de {0}.',
    },
  },
};
