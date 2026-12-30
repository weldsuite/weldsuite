---
title: Belgian VAT
description: Keep the books of a Belgian company in Dutch or French, calculate the periodic VAT return, copy its boxes into Intervat and correct earlier returns.
---

A Belgian entity starts with the Belgian chart of accounts, the Belgian VAT rates and a VAT return with the box numbers of Intervat. You copy the amounts into Intervat yourself: WeldBooks does not send the return. {% .lead %}

---

## Set up a Belgian entity

1. Create the entity as in [Set up WeldBooks](/weldbooks/get-started) and choose **Belgium (BE)** as the **Jurisdiction**.
2. Choose the **Language of your books**: **Dutch** or **French**. Your ledger accounts and the legal texts on your invoices are in that language.
3. Fill in the **VAT number**, like BE0123456749, and the **Business address**, then click **Create entity**.

An invoice also needs your **IBAN**. Add it under **Settings** → **Legal entities**.

---

## VAT rates and boxes

Every Belgian entity starts with the rates of 21%, 12%, 6% and 0%, and with rates for exempt sales, the cocontractant scheme, other EU countries, import and export. Each one is linked to its boxes, so pick the right rate on each invoice line, bill line and bank line, and the return fills itself in.

| What you book | Boxes |
| --- | --- |
| Sales at 6%, 12% or 21% | 01, 02 or 03, and the VAT in 54 |
| Sales at 0% or exempt | 00 |
| Sales on which your co-contractor owes the VAT | 45 |
| Services to businesses in other EU countries | 44 |
| Goods to businesses in other EU countries | 46 |
| Export, and sales in the One-Stop Shop | 47 |
| Credit notes you send | 48 or 49, and the VAT in 64 |
| Purchases | 81, 82 or 83, and the VAT you deduct in 59 |
| Purchases on which you owe the VAT | also 86, 87 or 88, and the VAT in 55, 56 or 57 |
| Credit notes you receive | 84 or 85, and the VAT in 63 |

The ledger account of a purchase decides between 81 (goods for resale and raw materials), 82 (services and other goods) and 83 (investments).

{% callout title="VAT you can only deduct in part" %}
WeldBooks deducts all the VAT of a line. For costs with limited deduction, such as a car, split the bill over two lines: one with the part you can deduct at 21%, and one with everything else, including its VAT, at **BTW 0%** (**TVA 0 %** in French books).
{% /callout %}

---

## Calculate the return

1. Go to **Reports** → **VAT returns** and click **Calculate new return**.
2. Choose **Quarterly** or **Monthly**, the **Year**, and the **Quarter** or **Month**.
3. Click **Calculate**.

The return opens with the VAT due, the deductible VAT and what is left to pay or to get back. **Check before you file** lists what is still open in the period. After you fixed something, open the **More actions** menu and click **Recalculate**.

A quarterly return is due on the 25th of the month after the quarter, and a monthly return on the 20th of the next month. When that is a weekend or a public holiday, it is the next working day. WeldBooks shows the date under **Important dates** on your home page.

---

## Copy the return into Intervat

1. Open the return and go to the **Return boxes** tab. Only the boxes with an amount are shown.
2. Click **Open Intervat** and sign in there.
3. Copy each amount with the button next to it, or click **Copy all boxes** to take the list with you. Leave the other boxes empty.
4. Compare box 71 or 72 with the total Intervat works out, and file the return there.
5. Back in WeldBooks, click **Mark as filed**. Fill in the **Filing reference (optional)** and the date.

{% figure src="/images/help/weldbooks-belgian-vat-return.png" alt="The boxes of a Belgian VAT return, each with its number, amount and a copy button" caption="Every box with its number in Intervat, ready to copy." /%}

---

## Correct an earlier return

If you book something into a period you already filed, open that return and click **Check for corrections** in the **More actions** menu. WeldBooks tells you how much the VAT changed. You add the difference to the next return:

1. Open the next return that is not filed and go to **Return boxes**.
2. Under **Corrections of earlier returns**, enter the VAT you still owe (box 61) or the VAT you get back (box 62).
3. Click **Save**. Recalculating the return keeps these amounts.

To keep filed periods from changing by accident, set the **Tax lock date** on the entity. See [Ledger and closing](/weldbooks/ledger#lock-dates).

---

## What WeldBooks does not make

You make these in Intervat yourself or with your accountant:

- the yearly list of customers with a VAT number (client listing),
- the list of sales to businesses in other EU countries (intracommunautaire opgave),
- the annual accounts for the National Bank.

---

## Next steps

- [Invoices and credit notes](/weldbooks/invoices)
- [Purchases](/weldbooks/purchases)
- [Work with your accountant](/weldbooks/accountant)
