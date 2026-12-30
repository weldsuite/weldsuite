/**
 * Text the Rust backend writes in WeldBooks documents: statements, the
 * documents customers receive, default e-mail texts and report exports. Not
 * registered in `./index.ts`: `pnpm rust:i18n` exports it as `books.<path>`
 * (`rust/catalogs/i18n`). `reports.msg` is keyed by the English label, which
 * is also what the code asks for.
 */
export const serverStrings = {
  /** A recurring invoice set to send itself that was not sent: why, and the daily run's in-app notice. */
  recurring: {
    send: {
      autoFinalizeOff: "Cannot send: the invoice is not finalized (turn on finalizing automatically).",
      finalizeFailed: "Cannot send: the invoice is not finalized ({error})",
      notFinalized: "Cannot send: the invoice is not finalized.",
      noAddress: "Cannot send: the contact has no e-mail address.",
      invalidAddress: "Cannot send: the contact's e-mail address is not valid.",
      mailNotSetUp: "Cannot send: e-mail is not set up on this server.",
      linkNotSetUp: "Cannot send: the public document link is not set up (PAY_PORTAL_PUBLIC_URL and a signing key).",
      mailRefused: "The mail server refused the e-mail.",
      notMarkedSent: "The e-mail went out, but the invoice could not be marked as sent: {error}",
      failed: "The e-mail could not be sent: {error}"
    },
    notice: {
      title: "Invoice {number} was not sent",
      body: "The recurring invoice made invoice {number}, but it could not be e-mailed to the customer. {reason}"
    }
  },
  /** What the project's manager is told about an installment that is due ("ready" or "waiting"). */
  secondPerson: {
    someone: "A colleague",
    ask: {
      title: "{person} asks for your yes",
      body: "{amount} to {supplier}. It goes out when you approve it too."
    },
    approved: {
      title: "{person} said yes",
      body: "{amount} to {supplier} can go to the bank now."
    }
  },
  /** E-invoices over Peppol: a delivery that failed, and the page made of one that came without a PDF. */
  peppol: {
    failed: {
      title: "E-invoice {number} did not arrive",
      body: "Invoice {number} could not be delivered over Peppol. {reason}"
    },
    /** Why it was not delivered, when WeldSuite knows; otherwise the access point's own text. */
    reason: {
      unconfirmed: "The access point did not confirm that it was delivered.",
      refused: "The customer's provider did not accept it.",
      left: "Your company left Peppol before it was sent.",
      unregistered: "Your company is not registered on Peppol.",
      invalid: "The sender or the receiver has no valid Peppol ID.",
      file_missing: "The stored e-invoice is gone."
    },
    notFetched: "An e-invoice arrived over Peppol, but it could not be fetched. Ask the sender to send it again or by email. Reference: {reference}",
    otherTotal: "The e-invoice's total is {sent}, but these lines come to {bill}. Check the VAT before you approve it.",
    page: {
      invoice: "Invoice",
      creditNote: "Credit note",
      date: "Date",
      due: "Due date",
      description: "Description",
      quantity: "Quantity",
      unitPrice: "Price",
      tax: "VAT",
      amount: "Amount",
      subtotal: "Subtotal",
      total: "Total",
      notes: "Notes",
      payment: "Payment",
      from: "From",
      to: "To"
    }
  },
  installments: {
    ready: {
      title: "Draft invoice ready: {name}",
      body: "Installment {name} of {project} is due. Check its draft invoice and send it."
    },
    waiting: {
      title: "Installment {name} can't be invoiced yet",
      body: "It is due for {project}, but there is no draft invoice. {reason}"
    },
    blocked: {
      noCustomer: "Set the project's customer first.",
      notBillable: "The project is not billable.",
      noPrice: "Set the project's price first.",
      noEntity: "Its legal entity no longer exists."
    }
  },
  statement: {
    title: "Statement of open items",
    invoice: "Invoice",
    creditNote: "Credit note",
    document: "Document",
    date: "Date",
    dueDate: "Due date",
    amount: "Amount",
    balance: "Balance",
    total: "Total due",
    from: "From",
    to: "To",
    nothingOpen: "Nothing is open.",
    vatNumber: "VAT number"
  },
  document: {
    description: "Description",
    quantity: "Qty",
    unitPrice: "Unit price",
    tax: "VAT",
    amount: "Amount",
    subtotal: "Subtotal",
    total: "Total",
    paid: "Paid",
    balanceDue: "Balance due",
    notes: "Notes",
    payment: "Payment",
    from: "From",
    to: "To",
    invoice: "Invoice",
    creditNote: "Credit note",
    quote: "Quote",
    issueDate: "Date",
    dueDate: "Due date",
    validUntil: "Valid until",
    reference: "Reference",
    vat: "VAT number",
    registration: "Registration number",
    payTo: "Please transfer the amount to IBAN",
    payRef: "quoting",
    scanToPay: "Scan to pay with your banking app",
    payOnline: "Pay online:",
    termsDays: "Payment within {days} days"
  },
  delivery: {
    openInvoices: "Open invoices:"
  },
  currency: {
    INR: "Indian Rupee",
    BRL: "Brazilian Real"
  },
  email: {
    invoice: {
      subject: "Invoice {number} from {companyName}",
      body: "Dear {customerName},\n\nPlease find invoice {number} from {companyName} for {amount}. We kindly ask you to pay it before {dueDate}.\n\nYou can view and pay the invoice at {link}.\n\nKind regards,\n{companyName}"
    },
    creditNote: {
      subject: "Credit note {number} from {companyName}",
      body: "Dear {customerName},\n\nPlease find credit note {number} from {companyName} for {amount}.\n\nYou can view it at {link}.\n\nKind regards,\n{companyName}"
    },
    quote: {
      subject: "Quote {number} from {companyName}",
      body: "Dear {customerName},\n\nPlease find quote {number} from {companyName} for {amount}. The quote is valid until {dueDate}.\n\nYou can view and accept it at {link}.\n\nKind regards,\n{companyName}"
    },
    reminder1: {
      subject: "Reminder: invoice {number}",
      body: "Dear {customerName},\n\nOur records show that invoice {number} for {amount} has not been paid yet. It was due on {dueDate}. The payment may have been overlooked.\n\nYou can view and pay the invoice at {link}.\n\nKind regards,\n{companyName}"
    },
    reminder2: {
      subject: "Second reminder: invoice {number}",
      body: "Dear {customerName},\n\nDespite our earlier reminder we have not yet received invoice {number} for {amount} (due {dueDate}). Please pay it as soon as possible.\n\nYou can pay at {link}.\n\nKind regards,\n{companyName}"
    },
    reminder3: {
      subject: "Final notice: invoice {number}",
      body: "Dear {customerName},\n\nInvoice {number} for {amount} (due {dueDate}) is still unpaid despite our reminders. This is our final notice.\n\nPlease pay the amount within 14 days at {link}.\n\nKind regards,\n{companyName}"
    },
    statutoryNotice: {
      subject: "Final notice (14-day letter): invoice {number}",
      body: "Dear {customerName},\n\nInvoice {number} for {amount} (due {dueDate}) is still unpaid despite our reminders.\n\nPlease pay the outstanding {totalClaim} within {noticeDays} days of receiving this letter at {link}. If you do not, we are entitled to charge extrajudicial collection costs of {collectionCosts} and statutory interest.\n\nKind regards,\n{companyName}"
    },
    statutoryClaim: {
      subject: "Demand incl. collection costs: invoice {number}",
      body: "Dear {customerName},\n\nInvoice {number} for {amount} (due {dueDate}) is still unpaid. We therefore charge extrajudicial collection costs of {collectionCosts} and statutory interest of {interest}.\n\nPlease pay a total of {totalClaim} immediately at {link}.\n\nKind regards,\n{companyName}"
    }
  },
  reports: {
    msg: {
      Income: "Income",
      "Total income": "Total income",
      "Cost of goods sold": "Cost of goods sold",
      "Total cost of goods sold": "Total cost of goods sold",
      "Gross profit": "Gross profit",
      Expenses: "Expenses",
      "Total expenses": "Total expenses",
      "Net operating income": "Net operating income",
      "Other income": "Other income",
      "Total other income": "Total other income",
      "Other expenses": "Other expenses",
      "Total other expenses": "Total other expenses",
      "Net other income": "Net other income",
      "Net income": "Net income",
      "Profit and loss": "Profit and loss",
      Assets: "Assets",
      "Total assets": "Total assets",
      Liabilities: "Liabilities",
      "Total liabilities": "Total liabilities",
      Equity: "Equity",
      "Total equity": "Total equity",
      "Total liabilities and equity": "Total liabilities and equity",
      "Balance sheet": "Balance sheet",
      Debit: "Debit",
      Credit: "Credit",
      Total: "Total",
      "Trial balance": "Trial balance",
      Date: "Date",
      Entry: "Entry",
      Balance: "Balance",
      "Opening balance": "Opening balance",
      "Closing balance": "Closing balance",
      "Only the lines of the requested page are listed.": "Only the lines of the requested page are listed.",
      "Operating activities": "Operating activities",
      "Investing activities": "Investing activities",
      "Financing activities": "Financing activities",
      "Customer receipts": "Customer receipts",
      "Supplier payments": "Supplier payments",
      "Operating expenses paid": "Operating expenses paid",
      Taxes: "Taxes",
      Payroll: "Payroll",
      "Other operating": "Other operating",
      "Fixed assets": "Fixed assets",
      Loans: "Loans",
      "Opening cash balance": "Opening cash balance",
      "Net change in cash": "Net change in cash",
      "Closing cash balance": "Closing cash balance",
      "By month": "By month",
      "Cash flow": "Cash flow",
      Inflows: "Inflows",
      Outflows: "Outflows",
      Net: "Net",
      "Movements on the cash and bank accounts of the ledger, grouped by what the other side of each entry says the money was for.": "Movements on the cash and bank accounts of the ledger, grouped by what the other side of each entry says the money was for.",
      "Revenue by customer": "Revenue by customer",
      Revenue: "Revenue",
      "Expenses by category": "Expenses by category",
      Expense: "Expense",
      Current: "Current",
      "Aged receivables": "Aged receivables",
      "Aged payables": "Aged payables",
      Change: "Change",
      "Change %": "Change %",
      Code: "Code",
      Name: "Name",
      Cash: "Cash",
      Accrual: "Accrual",
      operating: "operating",
      investing: "investing",
      financing: "financing",
      "Basis: {0}": "Basis: {0}",
      "Amounts in {0}": "Amounts in {0}",
      "Period: {0} to {1}": "Period: {0} to {1}",
      "As of {0}": "As of {0}",
      "{0} days": "{0} days",
      "Assets and liabilities plus equity differ by {0}.": "Assets and liabilities plus equity differ by {0}.",
      "General ledger: {0} {1}": "General ledger: {0} {1}",
      "Net cash from {0} activities": "Net cash from {0} activities",
      "Open documents as of {0}.": "Open documents as of {0}."
    }
  }
};
