---
title: Invoices and credit notes
description: Create an invoice, finalize it, e-mail it to your customer, record the payment, and correct it with a credit note.
---

An invoice in WeldBooks starts as a draft you can change freely. When you finalize it, it is booked in the ledger and locked, and from then on you correct it with a credit note. {% .lead %}

---

## Create an invoice

1. Go to **Sales** → **Invoices**, click **New invoice** and choose **New invoice** in the menu.
2. Under **Basic information**, choose the **Customer**. If you have no customers yet, click **Add customer**. New customers are added in **Contacts**; see [Contacts](/weldbooks/contacts).
3. Check the **Issue date** and **Due date**. The due date follows the customer's payment terms.
4. Optionally fill in a **Reference**, such as the customer's PO number, and pick a **Template** for the layout.
5. Under **Line items**, describe each line with a **Description**, **Quantity**, **Unit price** and **VAT rate**. Add a **Discount %** if you give one. Click **Add line** for more lines, or pick a product to fill a line in.
6. Under **Notes**, write what the customer should read in **Notes (visible on invoice)**. **Internal notes** stay inside WeldBooks.
7. Click **Create draft**.

{% video src="/videos/help/weldbooks-invoices.mp4" poster="/videos/help/weldbooks-invoices.jpg" title="How to create an invoice" caption="Click New invoice, choose the customer, fill in the line items and notes, and click Create draft." /%}

The preview next to the form shows the invoice as it will print. The invoice number is given when you save.

{% callout title="Create and mark as sent" %}
**Create and mark as sent** finalizes the invoice and marks it as sent, but it does not e-mail it. Use it when you send the PDF yourself. To e-mail the invoice from WeldBooks, use **Send** on the invoice.
{% /callout %}

### Make an invoice from one sentence

Click **New invoice** and choose **From one sentence** in the menu. Type who you want to invoice and for what, for example "Invoice Bakker for last week". WeldBooks finds the customer, the hours and costs in WeldFlow that are not invoiced yet and the prices you used before, and shows the invoice with where each line comes from.

- To change it, type that too: "10% discount" or "30 days to pay".
- Click **Send it** to finalize and e-mail the invoice, or **Edit it myself** to open the form.
- WeldBooks never makes up a price. When it does not know one, it asks you.

The invoice stays a draft until you send it. This needs AI to be available in your workspace.

### Bill to a different address

The **Billing address** comes from the customer. Under **Addresses**, turn on **Ship to a different address** to add a **Shipping address** for this invoice.

### Invoice in another currency

Choose the **Currency** under **Basic information**. The **Exchange rate** is **Automatic**: WeldBooks uses the rate of the issue date. To use your own rate, type the amount in that currency for one unit of your own currency. The ledger and your reports stay in your own currency.

---

## Finalize the invoice

Open the draft and click **Finalize**. WeldBooks asks you to confirm, because finalizing:

- books the invoice in the ledger, with its VAT,
- locks it: you can no longer edit or delete it,
- does not send it to the customer yet.

If the invoice shows **Business details needed for invoices**, add the missing details first. See [Set up WeldBooks](/weldbooks/get-started#add-the-business-details-invoices-need).

A draft you no longer need can be removed with **Discard draft**. **Cancel invoice** is only possible for an invoice that was never finalized; a finalized invoice needs a credit note instead.

---

## Send the invoice by e-mail

1. Open the invoice and click **Send**. On a draft, **Send** is under **More actions** (the three dots).
2. Check **To**. It is filled in from the customer. Add more addresses, separated by a comma, or put them in **Cc**. You can send to at most 10 addresses.
3. The **Subject** and **Message** come from your e-mail text, with the customer's name, the amount and the due date filled in. To change them for this e-mail only, click **Write your own text**.
4. Leave **Attach the PDF** and **Include the online link** on, or turn them off.
5. Click **Send**.

A draft is finalized first, so check it before you send. WeldSuite sends the e-mail in your company's name. If the customer replies, the answer goes to your company's e-mail address.

The online link opens the invoice on **pay.weldsuite.eu**, where your customer can view it, download the PDF and pay. See [Get paid online and send reminders](/weldbooks/get-paid).

To change the standard texts, go to **Settings** → **Bookkeeping & payroll**, open the entity, and use **E-mail texts** on the **WeldBooks** tab. There is a text per e-mail (**Invoice**, **Quote**, **Reminder 1** to **Reminder 3**, **Credit note**) in Dutch and in English.

### See what happened

The invoice panel shows **What happened**: when it was created, e-mailed, viewed online (and how often), each reminder, and each payment. If an e-mail bounces, the invoice shows **E-mail bounced** and it appears under **E-mail not delivered** in **To process**. Check the address and send it again.

Other ways to share the invoice are in the **More actions** menu: **Download PDF** and **Copy link**.

---

## Record a payment

Most payments record themselves: when you process the bank line, WeldBooks suggests the invoice it pays. See [Bank accounts and transactions](/weldbooks/banking). Online payments are booked automatically too.

To record a payment by hand, for example a cash payment:

1. Open the invoice and click **Record payment**.
2. Fill in the **Amount**, **Date** and **Payment method**, such as **Bank transfer**, **Cash** or **iDEAL**.
3. Optionally add a **Reference**.
4. Click **Record payment**.

A partly paid invoice shows **Partial** with the balance that is still due. The **Payments** tab lists every payment. There you can also **Link bank transaction** to a payment you recorded by hand, **Undo bank match**, or **Delete payment**.

---

## Correct an invoice with a credit note

A credit note cancels all or part of a finalized invoice.

1. Open the invoice. In the **More actions** menu, click **Create credit note**.
2. A draft credit note opens that copies the invoice. Change the lines and amounts to what you want to credit.
3. Finalize the credit note, and send it like an invoice.

You can also start from the **Invoices** list: click **New invoice**, choose **New credit note** in the menu, pick the **Invoice to credit** and click **Create credit note**.

What happens to the credit:

- If the invoice is still open, open the credit note and click **Apply to the invoice**. The invoice's balance goes down.
- If the customer already paid, record the money you pay back with **Record refund**.
- Credit you don't use yet stays on the customer, and shows under **Unapplied credit** in **To process**.

To see all credit notes, use the **Show** filter on the **Invoices** list and choose **Credit notes**.

---

## Write off an invoice you won't be paid for

When you no longer expect a customer to pay:

1. Open the invoice. In the **More actions** menu, click **Mark as uncollectible**.
2. Read what will be booked, then click **Write off**.

The open balance is booked as bad debt. For a Dutch, Belgian, German or French entity, the VAT on the unpaid part is not expensed: it is deducted in the VAT return of the period you write it off in. If the customer pays after all, use **Record payment after write-off**; that VAT is then owed again.

---

## Find invoices

The **Invoices** list shows the **Balance due**, how many days an invoice is **Overdue**, the last **Reminder** sent, and whether the customer **Viewed** it online.

{% figure src="/images/help/weldbooks-invoices.png" alt="The Invoices list grouped by status, with two overdue invoices and their reminders at the top" caption="Invoices are grouped by status, with overdue invoices and the reminders sent to them at the top." /%}

- Filter by **Status**: **Draft**, **Finalized**, **Sent**, **Partial**, **Overdue**, **Paid**, **Cancelled** or **Uncollectible**.
- Use the **Show** filter for **Open**, **Overdue**, **Credit notes** or **E-mail bounced**.
- Select overdue invoices to send them a reminder in one go.

---

## Next steps

- [Get paid online and send reminders](/weldbooks/get-paid)
- [Quotes, recurring invoices and time](/weldbooks/quotes-and-recurring)
- [Contacts](/weldbooks/contacts)
- [Bank accounts and transactions](/weldbooks/banking)
