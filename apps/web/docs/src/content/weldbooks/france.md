---
title: French VAT
description: Keep the books of a French company on the plan comptable général, calculate the CA3, copy its lines into impots.gouv.fr and correct a return you filed.
---

A French entity starts with the ledger accounts of the plan comptable général, the VAT rates of mainland France and a VAT return with the lines of the CA3. You copy the amounts into impots.gouv.fr yourself: WeldBooks does not send the return. {% .lead %}

---

## Set up a French entity

1. Create the entity as in [Set up WeldBooks](/weldbooks/get-started) and choose **France (FR)** as the **Jurisdiction**.
2. Fill in the **VAT number**, like FR44732829320, and the **Business address**, then click **Create entity**.
3. Add your **SIREN or SIRET** under **Settings** → **Legal entities**. An invoice needs it.

Your ledger accounts and VAT rates have their French names, so your accountant recognizes them. Invoices are in French for an entity with a French locale. Each one states that there is no discount for early payment, the interest on late payment and the fixed sum of €40 for recovery costs, as French law asks.

A company also states its legal form and share capital, such as "SAS au capital de 10 000 €". Add that text to your invoices yourself, for example in the terms.

---

## VAT rates and lines

Every French entity starts with these rates. Each one is linked to its lines, so pick the right rate on each invoice line, bill line and bank line, and the return fills itself in.

| What you book | Rate | Lines |
| --- | --- | --- |
| Sales with VAT | **TVA 20 %**, **TVA 10 %**, **TVA 5,5 %**, **TVA 2,1 %** | A1, and 08, 9B, 09 or T6 |
| Exempt sales | **Exonéré de TVA (art. 261 du CGI)** | E2 |
| Sales in France on which your customer owes the VAT | **Autoliquidation par le client (sous-traitance BTP)** | E2 |
| Services to businesses in other EU countries | **Services à des entreprises de l’UE** | E2 |
| Services to customers outside the EU | **Services hors UE (non soumis à la TVA)** | E2 |
| Goods to businesses in other EU countries | **Livraison intracommunautaire** | F2 |
| Goods to customers outside the EU | **Exportation hors UE** | E1 |
| Sales in the One-Stop Shop | the rate of the customer's country | E3 |
| Purchases with VAT | **TVA 20 %**, **TVA 10 %**, **TVA 5,5 %**, **TVA 2,1 %** | 20, or 19 for fixed assets |
| Goods from other EU countries | **Acquisition intracommunautaire** | B2, 17 and the line of the rate, and 19 or 20 |
| Services from suppliers outside France | **Services d’un prestataire étranger 20 %** | A3 and 08, and 19 or 20 |
| Subcontracted building work | **Achat en autoliquidation 20 % (sous-traitance BTP)** | A2 and 08, and 19 or 20 |
| Imports | **Importation** | A4, 24 and I1, I2 or I4, and 19 or 20 |

A credit note does not lower the line of the sale. The CA3 has separate lines: B5 or F8 for the amount and 21 for the VAT. The VAT on a credit note from a supplier is in line 15. The VAT on an invoice you write off as uncollectible is in line 21.

The VAT on fixed assets goes in line 19 when you book the purchase on a ledger account of class 2.

{% callout title="Not for every company yet" %}
WeldBooks does not handle the small-business exemption (franchise en base de TVA) for a French entity yet, or the VAT rates of Corsica and the overseas departments.
{% /callout %}

---

## Services: check when the VAT is due

WeldBooks counts VAT on the date of the invoice. That is right for most goods. For services, French VAT is due when your customer pays, unless you chose to pay it on invoices (**option pour les débits**).

- **You made that choice**: state "Option pour le paiement de la taxe d'après les débits" on your invoices, for example in the terms.
- **You did not**: WeldBooks can count a sale in an earlier return than you have to. Work out lines A1 and 08 to 13 with your accountant before you file.

---

## Calculate the return

1. Go to **Reports** → **VAT returns** and click **Calculate new return**.
2. Choose **Quarterly** or **Monthly**, the **Year**, and the **Quarter** or **Month**.
3. Click **Calculate**.

The return opens with the VAT due, the deductible VAT and what is left to pay or to get back. **Check before you file** lists what is still open in the period. After you fixed something, open the **More actions** menu and click **Recalculate**.

The yearly return (CA12) ended on 1 January 2027. Since then you file every quarter, or every month when your yearly sales are above €1,000,000.

A return is due between the 15th and the 24th of the month after the period. Your own day depends on your legal form, department and SIREN, and is in your account on impots.gouv.fr. WeldBooks shows the 15th under **Important dates** on your home page, so you are never late.

---

## Fill in the credit of your previous return

Did your previous return end with a VAT credit that you did not ask to be paid out? Open the return, go to **Return boxes** and enter the amount of line 27 of that previous return under **Credit of your previous return**. It counts in line 22. Click **Save**. Recalculating the return keeps the amount.

---

## Copy the return into impots.gouv.fr

1. Open the return and go to the **Return boxes** tab. Only the lines with an amount are shown.
2. Click **Open impots.gouv.fr**, sign in to your business account and open the VAT return of the period.
3. Copy each amount with the button next to it, or click **Copy all boxes** to take the list with you. A line with a rate has two amounts: the one without VAT, then the VAT.
4. For imports, compare I1 to I5 with the amounts that customs filled in for you. Customs has the last word.
5. Compare line 28, or line 25 for a credit, with the total on the site, and file the return there. With a credit, choose there how much you want paid out (line 26).
6. Back in WeldBooks, click **Mark as filed**. Fill in the **Filing reference (optional)** and the date.

{% figure src="/images/help/weldbooks-french-vat-return.png" alt="The lines of a French VAT return, each with its number, amount and a copy button" caption="Every line with its number on the CA3, ready to copy." /%}

The CA3 takes whole euros. WeldBooks rounds every line, so the VAT due can differ by some euros from your ledger.

---

## Correct a return you filed

In France a corrected return replaces the one you filed for the same period.

1. Book what was missing. Filing sets the **Tax lock date**, so an admin has to move that date back first. See [Ledger and closing](/weldbooks/ledger#lock-dates).
2. Open the return you filed and click **Check for corrections** in the **More actions** menu.
3. When an amount on the return changed, WeldBooks makes a corrected return of the same period and opens it.
4. File a corrective return (déclaration rectificative) for the period on impots.gouv.fr and copy the amounts into it. You pay only the difference. When you paid too much, ask for it back with a message to the tax office from your account.
5. Click **Mark as filed** in WeldBooks.

---

## What WeldBooks does not make

You make these yourself or with your accountant:

- the statement of goods sold to businesses in other EU countries (état récapitulatif) and the one of services (DES),
- the request to have a VAT credit paid out (form 3519),
- the other taxes on the CA3 and its annex,
- the electronic invoices and payment data that French law asks for (Factur-X and e-reporting),
- the annual accounts (liasse fiscale) and the audit file (FEC).

---

## Next steps

- [Invoices and credit notes](/weldbooks/invoices)
- [Purchases](/weldbooks/purchases)
- [Work with your accountant](/weldbooks/accountant)
