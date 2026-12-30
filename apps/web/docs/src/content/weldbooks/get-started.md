---
title: Set up WeldBooks
description: Create your first entity, add the business details every invoice needs, and set up numbering, ledger accounts and opening balances.
---

Before you send your first invoice, WeldBooks needs to know which company it keeps the books for. That company is an entity. This guide takes you from an empty WeldBooks to books you can work in. {% .lead %}

---

## Create your first entity

The first time you open WeldBooks, it shows **Set up your first entity**.

1. Click **Create entity**. The **Welcome to WeldBooks** dialog opens.
2. Choose **Create a new entity**, or **Use an existing legal entity** if the company is already in **Settings** → **Legal entities** (for example because WeldHR uses it). An existing legal entity brings its name, address and tax numbers.
3. Fill in **Name**, **Jurisdiction** and **Currency**.
4. Fill in the **VAT number** if you have one (for India, the **GSTIN**).
5. Fill in the **Business address**. It is printed on every invoice, and an invoice can't be finalized without it.
6. Click **Create entity**.

WeldBooks sets up the chart of accounts and the tax rates of the jurisdiction for you. For a Dutch entity, for example, you get the BTW rates (21%, 9%, 0%, reverse charge, EU and export) already linked to the right boxes of the VAT return.

For a Belgian entity you also choose the **Language of your books**, Dutch or French. See [Belgian VAT](/weldbooks/belgium).

US and Brazilian companies need more details than this dialog asks for. Choosing **United States (US)** shows **Start US setup**, and choosing **Brazil (BR)** shows **Set up Brazilian entity**. Both open the full form in Settings. See [Set up a US company](/weldbooks/us/setup) and [India and Brazil](/weldbooks/india-and-brazil).

{% callout title="More than one company" %}
Each company gets its own entity with its own books. Click the entity name at the top of the WeldBooks sidebar to switch, or choose **New entity…** to add another. Everything you see in WeldBooks belongs to the entity selected there.
{% /callout %}

---

## Where entity settings live

The settings of an entity are in two places in **Settings**:

| Page | What you set there |
| --- | --- |
| **Settings** → **Legal entities** | Name, address, country, currency, tax numbers and bank details. WeldBooks and WeldHR both use this list. |
| **Settings** → **Bookkeeping & payroll** | How WeldBooks keeps the books of each entity. Open an entity to see the **Details** and **WeldBooks** tabs. |

On the **Details** tab you find the company details, the fiscal year, numbering and lock dates.

On the **WeldBooks** tab you set invoice templates, e-mail texts, payment reminders, online payments, payment differences and the inbox address. Each has its own guide, linked from [Next steps](#next-steps). The tab starts with a reminder that the name, address, country, currency, tax numbers and bank details are managed in **Settings** → **Legal entities**, with an **Open legal entities** button.

---

## Add the business details invoices need

Some countries require details on every invoice. In the Netherlands an invoice must show your VAT number, Chamber of Commerce number, IBAN and address.

When one is missing, the invoice shows **Business details needed for invoices**. You can still save the invoice as a draft, but you can't finalize or send it.

1. Click **Add business details** on the notice.
2. Fill in what is missing.
3. Click **Save details**.

If you can't edit the company settings, ask someone who can.

---

## Set the fiscal year

On the **Details** tab, **Fiscal year starts in** sets the first month of your financial year. Set it before you book anything: once there are postings or fiscal periods, it can't be changed.

---

## Continue your invoice numbers

If you used other software before, continue its numbering so no invoice number is used twice.

1. Go to **Settings** → **Bookkeeping & payroll** and open the entity.
2. On the **Details** tab, find **Numbering**.
3. For **Invoices**, **Credit notes**, **Bills** and **Journal entries**, set the **Prefix**, the **Next number** and the number of **Digits**. The preview shows the next number.
4. Click **Save numbering**.

The next number can only go up. Raising it after documents have been numbered leaves a gap in the series.

---

## Check your ledger accounts

Go to **Accountant** → **Ledger accounts** to see the chart of accounts, grouped into **Assets**, **Liabilities**, **Equity**, **Revenue** and **Expenses**. Most businesses can start with the chart WeldBooks set up.

To add an account, click **New account** and fill in the **Account code**, **Account name**, **Account type** and **Normal side** (debit or credit). See [Ledger and closing](/weldbooks/ledger).

---

## Bring in opening balances

If the business already existed, enter the balances from your previous bookkeeping as one journal entry.

1. Go to **Accountant** → **Journal entries** and click **New entry**.
2. Set the **Date** to the last day before you start in WeldBooks.
3. Add a line per account with its balance in **Debit** or **Credit**. Use your last balance sheet: bank, receivables, payables, VAT, equity and so on.
4. When the totals match, click **Create entry**, then **Post entry**.

Open invoices and bills from before your start date can also be entered one by one, so you can match their payments later.

---

## Add your bank account

Go to **Bank** → **Accounts** and click **Add bank account**. Fill in the name, **IBAN** and **Currency**, and pick the **Ledger account** it books to. Then import a statement or connect the bank. See [Bank accounts and transactions](/weldbooks/banking).

---

## Make your invoices look like yours

On the entity's **WeldBooks** tab, **Invoice templates** → **Manage templates** opens the invoice designer.

1. Click **New template** and start from a preset, such as **Classic**, **Modern**, **Minimal** or **Letterhead**.
2. Choose the paper size (**A4** or **Letter**), fonts and colours.
3. Add, move or remove blocks: your logo, **From / Seller**, **Bill to**, **Line items**, **Totals**, **Payment details**, **Notes**, **Terms** and more.
4. Save the template, then choose **Set as default** in the template list.

Until you make a template, invoices print with the built-in layout. You can pick a different template on each invoice.

---

## Classes and locations

To split your reports by department, product line, site or region, add classes and locations in **Settings** → **Apps** → **WeldBooks**, on the **Dimensions** tab. You can then tag invoice, bill and journal lines with them and filter reports by them.

---

## Next steps

- [Overview and To process](/weldbooks/to-process)
- [Invoices and credit notes](/weldbooks/invoices)
- [Get paid online and send reminders](/weldbooks/get-paid)
- [Purchases](/weldbooks/purchases)
- [Bank accounts and transactions](/weldbooks/banking)
