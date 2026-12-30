---
title: German VAT
description: Keep the books of a German company on the SKR03 chart, calculate the Umsatzsteuer-Voranmeldung, copy its boxes into ELSTER and correct a return you filed.
---

A German entity starts with the ledger accounts of the DATEV chart SKR03, the German VAT rates and a VAT return with the box numbers (Kennzahlen) of the Umsatzsteuer-Voranmeldung. You copy the amounts into ELSTER yourself: WeldBooks does not send the return. {% .lead %}

---

## Set up a German entity

1. Create the entity as in [Set up WeldBooks](/weldbooks/get-started) and choose **Germany (DE)** as the **Jurisdiction**.
2. Fill in the **VAT number**, like DE136695976, and the **Business address**, then click **Create entity**.

No VAT ID (USt-IdNr.) yet? Add your **Tax number (Steuernummer)** under **Settings** → **Legal entities** instead. An invoice needs one of the two. For sales to businesses in other EU countries you always need the VAT ID.

Your ledger accounts and VAT rates have their German names, so your tax adviser recognizes them. Invoices are in German for an entity with a German locale, and each one says that the date of supply is the invoice date unless you state another date on the line.

---

## VAT rates and boxes

Every German entity starts with these rates. Each one is linked to its boxes, so pick the right rate on each invoice line, bill line and bank line, and the return fills itself in.

| What you book | Rate | Boxes |
| --- | --- | --- |
| Sales at 19% or 7% | **USt 19 %**, **USt 7 %** | 81 or 86 |
| Solar panels at 0% | **USt 0 % (Photovoltaik)** | 87 |
| Exempt sales | **Steuerfrei (§ 4 UStG)** | 48 |
| Sales in Germany on which your customer owes the VAT | **Steuerschuld des Kunden (§ 13b UStG)** | 60 |
| Services to businesses in other EU countries | **Leistungen an EU-Unternehmen** | 21 |
| Goods to businesses in other EU countries | **Innergemeinschaftliche Lieferung** | 41 |
| Goods to customers outside the EU | **Ausfuhr in Drittländer** | 43 |
| Services to customers outside the EU | **Leistungen außerhalb der EU (nicht steuerbar)** | 45 |
| Sales in the One-Stop Shop | the rate of the customer's country | 45 |
| Purchases with VAT | **USt 19 %**, **USt 7 %** | 66 |
| Goods from other EU countries | **Innergemeinschaftlicher Erwerb** | 89 or 93, and the VAT you deduct in 61 |
| Services from businesses in other EU countries | **Leistungen von EU-Unternehmen 19 % (§ 13b UStG)** | 46 and 47, and 67 |
| Other purchases on which you owe the VAT | **Andere Leistungen nach § 13b UStG 19 %** | 84 and 85, and 67 |

A credit note takes its amount off the box of what it credits. An invoice you write off as uncollectible comes off its box as well, and is stated once more in box 50.

{% callout title="Small businesses (Kleinunternehmer)" %}
WeldBooks does not handle the small-business exemption of § 19 UStG for a German entity yet.
{% /callout %}

---

## Calculate the return

1. Go to **Reports** → **VAT returns** and click **Calculate new return**.
2. Choose **Quarterly** or **Monthly**, the **Year**, and the **Quarter** or **Month**. Your tax office decides which one applies to you.
3. Click **Calculate**.

The return opens with the VAT due, the deductible VAT and what is left to pay or to get back. **Check before you file** lists what is still open in the period. After you fixed something, open the **More actions** menu and click **Recalculate**.

A return is due on the 10th of the month after the period. When that is a weekend or a public holiday, it is the next working day. WeldBooks shows the date under **Important dates** on your home page. With a filing extension (Dauerfristverlängerung) you have one month more; WeldBooks does not count that in.

---

## Fill in what WeldBooks does not know

Two amounts are not in your invoices and bills. Open the return, go to **Return boxes** and fill them in under **Amounts WeldBooks does not know**:

- **Import VAT you paid**: the VAT on the notice of customs or on the bill of your carrier (box 62). Book it on the account **Bezahlte Einfuhrumsatzsteuer**.
- **Special prepayment to deduct**: only with a filing extension, in the last return of the year (box 39).

Click **Save**. Recalculating the return keeps these amounts.

---

## VAT on the invoice date

WeldBooks counts the VAT on your sales on the date of the invoice (Soll-Versteuerung). Did the tax office allow you to pay it once your customers have paid (Ist-Versteuerung)? WeldBooks does not calculate that return yet, so work out the sales boxes with your tax adviser.

---

## Copy the return into ELSTER

1. Open the return and go to the **Return boxes** tab. Only the boxes with an amount are shown.
2. Click **Open ELSTER**, sign in and choose the form **Umsatzsteuer-Voranmeldung** of the right year.
3. Copy each amount with the button next to it, or click **Copy all boxes** to take the list with you. Leave the other boxes empty.
4. Compare box 83 with the total ELSTER works out, and file the return there.
5. Back in WeldBooks, click **Mark as filed**. Fill in the **Filing reference (optional)** and the date.

{% figure src="/images/help/weldbooks-german-vat-return.png" alt="The boxes of a German VAT return, each with its number, amount and a copy button" caption="Every box with its number in ELSTER, ready to copy." /%}

ELSTER takes amounts without VAT in whole euros and works out the VAT of 19% and 7% from them. WeldBooks does the same, so the VAT due can differ by some cents from your ledger.

---

## Correct a return you filed

In Germany you file the period once more, with all its amounts.

1. Book what was missing. Filing sets the **Tax lock date**, so an admin has to move that date back first. See [Ledger and closing](/weldbooks/ledger#lock-dates).
2. Open the return you filed and click **Check for corrections** in the **More actions** menu.
3. When an amount on the return changed, WeldBooks makes a corrected return of the same period and opens it.
4. Copy its boxes into a new Umsatzsteuer-Voranmeldung in ELSTER and mark it there as a corrected return (berichtigte Anmeldung).
5. Click **Mark as filed** in WeldBooks.

---

## What WeldBooks does not make

You make these in ELSTER yourself or with your tax adviser:

- the yearly VAT return (Umsatzsteuererklärung),
- the list of sales to businesses in other EU countries (Zusammenfassende Meldung),
- the application for the filing extension,
- the annual accounts and the E-Bilanz.

---

## Next steps

- [Invoices and credit notes](/weldbooks/invoices)
- [Purchases](/weldbooks/purchases)
- [Work with your accountant](/weldbooks/accountant)
