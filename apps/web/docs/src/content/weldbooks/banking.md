---
title: Bank accounts and transactions
description: Add your bank accounts, bring in bank lines by statement file or bank connection, and book every line to the invoice, bill or category it belongs to.
---

Every euro that moves on your bank account has to land somewhere in your books. WeldBooks brings in the bank lines, suggests what each one pays, and remembers how you booked the last one. {% .lead %}

---

## Add a bank account

1. Go to **Bank** → **Accounts** and click **Add bank account**.
2. Fill in the **Name**, **IBAN**, **BIC**, **Bank name** and **Account holder**.
3. Choose the **Currency** and the **Ledger account** the account books to.
4. Tick **Make this the default bank account** if it is your main account.
5. Leave **Auto-reconcile imported transactions with ≥ 80% match confidence** on to let WeldBooks book the sure matches by itself.
6. Click **Create bank account**.

Add each account you use for the business: current account, savings, credit card. Money moved between them is booked as a transfer, not as income or an expense.

---

## Bring in your bank lines

There are two ways, and you can use both side by side.

### Import a statement file

1. Download a statement from your bank's portal as MT940 (`.sta`, `.mt940`), CAMT.053 (`.xml`) or CSV.
2. Go to **Bank** → **Import**.
3. Choose the **Bank account**, then the statement file.
4. Check the preview: the date range, the opening and closing balance, how many lines are new and how many were already imported.
5. Click **Import**.

Lines you imported before are skipped, so importing an overlapping statement is safe. If WeldBooks thinks the file belongs to another account, it asks before it imports. From a file with statements of several accounts, only those of the account you chose are imported. When none of them is for that account, nothing is imported.

For a CSV file, WeldBooks recognises the columns of most banks. If it can't, or the dates are ambiguous, click **Review CSV layout** and tell it which column holds the date, the amount and the description. The layout is saved for the bank account, so the next file imports without asking.

Imported the wrong file? Click **Undo import** on the result. The lines of that import are removed, except the ones you already booked.

### Connect your bank

Go to **Bank** → **Bank feeds** and click **Connect bank**. You sign in at your bank, approve access, and link each bank account to an account in WeldBooks. New transactions then arrive on their own.

Bank access ends after a while, as the bank requires. **To process** warns you under **Bank connections** before it does. Open the connection and click **Renew access** to keep transactions coming. The steps and the providers, Ponto and Enable Banking, are described in [Bank feeds and reconciliation](/weldbooks/us/bank-feeds).

### Add a line by hand

On **Bank** → **Accounts**, open an account and click **Add transaction** for a line that is not on a statement, such as a cash withdrawal you want to record now.

---

## Process your bank lines

Go to **Bank** → **Transactions** and choose the **Account**. The **To process** tab lists the lines that are not booked yet. Pick a line on the left.

### Accept the best match

WeldBooks looks for an open invoice, bill or receipt that fits the line, or a rule that applies. When it finds one, it shows it as **Best match**, for example **Link to invoice 2026-042**. Click it to book the line.

If the match isn't right, click **Not this one? Search** to find the document yourself.

### Or choose what the line is

| Action | Use it for |
| --- | --- |
| **Link several documents** | One payment for several invoices or bills, or a payment that differs from the amount due |
| **Book to a category** | Money that isn't an invoice or bill: bank fees, interest, a subscription paid by card. Choose the **Category**, **VAT rate** and, optionally, the **Contact** and **Project**. Click **Split** to spread one line over several categories. |
| **Add a receipt** | An expense you have a receipt for. Pick it from your inbox or upload it, and it is booked from the receipt. |
| **Transfer between accounts** | Money moved between your own accounts |
| **Paid privately** | A business expense paid from, or money taken to, the owner's private account |
| **Ignore** | A line that should stay out of the books |

Every action shows **Undo** right after, and the line goes back to **To process**.

### When the amounts don't match

When you link several documents and the bank line is more or less than the documents, WeldBooks asks what to do with the difference:

- **Leave** the rest **open** on the invoice or bill,
- **Keep** the extra **as credit for the contact**,
- **Book** the difference **to an account**, such as bank costs.

Small differences up to the rounding limit are booked by themselves. Set the accounts and the limit under **Payment differences** on the entity's **WeldBooks** tab in **Settings** → **Bookkeeping & payroll**: **Bank costs account**, **Payment discount account**, **Rounding account** and **Rounding limit**.

### Book many lines at once

Tick several lines with the same direction (all money in, or all money out) and click **Book to a category**. Every selected line is booked in full to the same category.

### Work from the keyboard

Move through the lines, accept the suggestion and undo without the mouse. Press `?` to see all shortcuts.

---

## Let rules book the lines for you

When you book the same counterparty to the same category a few times, WeldBooks offers **Make this a rule**. Accept it, and the next lines like it are booked automatically.

You can also make a rule yourself:

1. Go to **Bank** → **Rules** and click **New rule**.
2. Give it a **Name** and a **Priority**.
3. Choose the **Match mode**: **All conditions must match** or **Any condition matches**.
4. Add **Conditions** on the **Description**, **Counterparty name**, **Counterparty IBAN**, **Reference**, **Amount** or **Direction**.
5. Under **Actions**, choose the **Category account**, **Tax rate**, **Contact** or a **Description override**.
6. Leave **Active (apply during auto-reconcile)** on and click **Create rule**.

The **Booked automatically** tab shows every line booked without a person, with the reason: **Matched to a document**, **Transfer between your own accounts**, **Payment to the tax authority** or the rule that applied. Each one can be undone, and is then not booked by itself again. [Today and questions](/weldbooks/today) explains how to choose what is booked without asking.

---

## Money that is not a customer payment

Not every incoming amount is a sale. Refunds of fees, payment processor settlements, interest and owner deposits are booked to a category, not to an invoice:

| Money in | Book it to |
| --- | --- |
| Payment processor settlement, refund of fees | Other income or bank fees |
| Interest from the bank | An interest or other income account |
| Money the owner puts in | Equity |

The same goes for money out that is not a supplier bill: bank fees, card charges, tax payments and owner withdrawals. Don't create an invoice or a bill to your bank or to PayPal.

---

## Next steps

- [Purchases](/weldbooks/purchases)
- [Invoices and credit notes](/weldbooks/invoices)
- [Work with your accountant](/weldbooks/accountant)
- [Ledger and closing](/weldbooks/ledger)
