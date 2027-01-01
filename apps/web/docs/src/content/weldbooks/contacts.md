---
title: Contacts
description: Keep your customers and suppliers in one list, see everything you have with them, and set the defaults WeldBooks uses for them.
---

Customers and suppliers are one list in WeldBooks. A contact can be both, and its page shows everything you have with it: what it owes you, what you owe it, and every document and bank line in between. {% .lead %}

---

## Add a contact

1. Go to **Contacts** and click **New contact**.
2. Choose the **Type**: **Company** (any business, sole traders included) or **Person** (a private individual).
3. Choose the **Role**: **Customer**, **Supplier** or **Customer + supplier**.
4. Find the company or person in WeldCRM, or fill in the details of a new one. A contact you pick from WeldCRM is linked to that record, so name, e-mail, phone and tax details are kept in one place. A new contact stays in WeldBooks and does not appear in WeldCRM.
5. Fill in what you need:
   - **Name on invoices**, if it differs from the company name, such as a trading name,
   - **Contact person**, whose e-mail is used when the company has none,
   - **Email** and **Phone**,
   - **VAT number** and **Chamber of Commerce number**,
   - **IBAN** and **BIC**, needed to pay the supplier with a SEPA file,
   - **Payment Terms (days)**, which sets the due date of invoices to this contact,
   - the **Billing address** and, if different, the **Shipping address**,
   - **Notes**, for internal use only.
6. Click **Create contact**.

WeldBooks checks the VAT number, the IBAN and the Chamber of Commerce number, and tells you when one is not valid.

### Add a contact to WeldCRM

A contact you make in WeldBooks is not in WeldCRM. To work with it there too, open the contact and click **Add to WeldCRM**. It then shows up under Companies or People, and the button changes to **Open in WeldCRM**.

{% callout title="From WeldCRM" %}
A company or person in [WeldCRM](/weldcrm) has a **Finance** tab. If it isn't in WeldBooks yet, click **Add to WeldBooks** there. Once it is, the tab shows its recent invoices, open quotes and figures.
{% /callout %}

---

## Find a contact

The **Contacts** list shows everyone. Use the **Show** filter to see **All**, only **Customers** or only **Suppliers**, and the search box to find a name.

---

## The contact page

Open a contact to see four figures at the top: **To receive**, **Overdue**, **To pay them** and **Unbilled time**.

The buttons at the top start the work you do most with a contact: **New invoice**, **New quote** and **New bill**.

The tabs show the rest:

| Tab | What it shows |
| --- | --- |
| **Overview** | What is open now, and a timeline of everything with this contact, newest first |
| **Invoices**, **Quotes**, **Bills** | The documents with this contact, with an **Open** and **Overdue** filter |
| **Bank lines** | Money in and money out linked to this contact |
| **Credit** | Money received or paid that is not applied to a document yet. Click **Apply** to use it on an open invoice or bill. |
| **Chat** | Questions and notes about this contact |
| **Details** | The contact details you entered |
| **History** | Every change to the contact |

---

## Set defaults for a contact

Under **Defaults** on the contact page, set what WeldBooks fills in when you book a bill or write an invoice for this contact:

- **Expense account** and **VAT rate**, used for the lines of its bills,
- **Payment terms**,
- **Pause reminders**, to stop payment reminders to this contact for the selected entity. Other entities keep sending them.

---

## Send a statement

A statement lists everything a customer still has to pay on a date.

1. Open the contact and click **Send statement**.
2. Choose the date in **As of**. The preview shows the open invoices, credit notes and payments, with the days overdue.
3. Click **Download PDF**.

The statement can't be e-mailed from WeldBooks yet: attach the PDF to your own message.

---

## Archive or delete a contact

- **Archive** hides a contact from lists and pickers. Its invoices, bills and payments stay as they are. Use **Restore** to bring it back.
- **Delete** removes a contact for good. This only works while no invoice, bill, payment or other record refers to it. Otherwise, archive it instead.

---

## Next steps

- [Invoices and credit notes](/weldbooks/invoices)
- [Purchases](/weldbooks/purchases)
- [Quotes, recurring invoices and time](/weldbooks/quotes-and-recurring)
