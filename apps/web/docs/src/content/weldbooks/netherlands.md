---
title: Dutch VAT and annual reports
description: Calculate and file the Dutch VAT return and ICP declaration, use the small business schemes and the One-Stop Shop, download the XAF audit file and prepare the annual report for the KvK.
---

A Dutch entity gets everything the Belastingdienst and the KvK ask of a small business: the VAT return (BTW-aangifte), the ICP declaration, the XAF audit file and the annual report (jaarrekening). The figures come straight from your books. {% .lead %}

---

## How VAT gets into the return

Every Dutch entity starts with the BTW rates, each linked to a box of the VAT return:

| Tax rate | Box |
| --- | --- |
| BTW Hoog 21% | 1a |
| BTW Laag 9% | 1b |
| BTW Nul 0% | 1e |
| BTW Verlegd (reverse charge, on purchases) | 2a |
| BTW Export buiten EU | 3a |
| BTW Intracommunautair diensten, BTW ICL goederen | 3b |
| BTW Inkoop buiten EU | 4a |
| BTW Inkoop EU | 4b |
| BTW Voorbelasting 21%, BTW Voorbelasting 9% | 5b |

Pick the right rate on each invoice line, bill line and bank line booked to a category, and the return fills itself in.

### Add or retire a tax rate

You manage the rates of each entity under **Settings** → **Apps** → **WeldBooks** → **Tax rates**.

- **Add tax rate**: choose a **Tax treatment** (a rate you already have), so the new rate lands in the same box of the return, then give it a name and percentage.
- **Edit** changes the name, the description, the default and whether the rate is active. The percentage of an existing rate stays as it is, so earlier bookings keep reading the way you booked them. For a new percentage, add a new rate and deactivate the old one.
- **Deactivate** hides a rate from new documents. Past bookings keep it.
- **Delete** removes a rate. A rate that is used by bookings can't be deleted, only deactivated.

---

## Calculate a VAT return

1. Go to **Reports** → **VAT returns**.
2. Click **Calculate new return**.
3. Choose the **Period type** (**Quarterly**, **Monthly** or **Annual**), the **Year**, and the **Quarter** or **Month**.
4. Click **Calculate**.

The return opens with the boxes from **1a. Supplies and services taxed at the standard rate** to **5g. Total to pay / to reclaim**. The **Return boxes** tab shows every box.

### Check before you file

The return shows **Check before you file**: what is still open in the period and may change the figures.

- **Bank lines still to process**
- **Documents in the inbox that are not booked**
- **Expenses without a receipt**
- **Possible duplicates**
- **Draft invoices dated in this period**
- **Transfers between your accounts that are still open**

Each item links to the place to fix it. These are warnings: you can still file. After you fixed something, open the **More actions** menu and click **Recalculate**. Bookings made after the calculation are only included once you recalculate.

---

## File the VAT return

How you file depends on your WeldSuite:

- **Filing through Digipoort**: when the return shows **File**, click it to send it to the Belastingdienst. The status goes to **Sent**, then **Accepted** or **Rejected**. Use **Check status** in the **More actions** menu to see the latest. A rejected return shows the reason: correct the problem and file it again.
- **Filing yourself**: when the return shows **Mark as filed**, enter the boxes in Mijn Belastingdienst Zakelijk yourself. Then click **Mark as filed**, fill in the **Filing reference (optional)** and the date it was **Filed on**, and confirm. Nothing is sent from WeldBooks.

The Belastingdienst takes the return of a period from the 24th of its last month, so the return of the first quarter from March 24. Digipoort takes periods from 2026 on. File an earlier period in Mijn Belastingdienst Zakelijk, then choose **Mark as filed** in the **More actions** menu.

In both cases, **Download XML** in the **More actions** menu gives you the return as a file.

While a return of a past period is not filed, it shows as **Tax return to file** in **To process**. On **Today**, WeldAgent can take you through it step by step. See [Go through the VAT return](/weldbooks/today#go-through-the-vat-return).

### Sole traders: add your omzetbelastingnummer

A sole trader (eenmanszaak) has two numbers: the VAT ID (btw-id) that goes on invoices, and the omzetbelastingnummer the VAT return is filed under. Digipoort needs the second one. You find it in the letter from the Belastingdienst.

1. Go to **Settings** → **Bookkeeping & payroll** and open the entity.
2. Under **Tax identifiers**, fill in **Omzetbelastingnummer (sole traders)**.
3. Click **Save changes**.

The number contains your BSN, so WeldBooks stores it encrypted and shows only its last part. Members who may see tax IDs can reveal it, and every reveal is logged. A BV, NV or VOF leaves the field empty.

### Correct a filed return

If you book something into a period you already filed, open the return and click **Check for corrections** in the **More actions** menu. WeldBooks compares the return with the ledger. When a correction (suppletie) is needed, it makes a correction return and opens it. The **Correction deadline** shows until when you can file it.

File the correction the same way as the return itself: click **File**, or enter it in Mijn Belastingdienst Zakelijk and click **Mark as filed**. A correction can be filed once its period has ended.

To keep filed periods from changing by accident, set the **Tax lock date** on the entity. See [Ledger and closing](/weldbooks/ledger#lock-dates).

### Webshop sales missing from a return

Invoices for webshop orders that were booked from 21 November 2026 until WeldBooks was corrected can be missing from the VAT return, although they are in your ledger. Sales to businesses in other EU countries can be missing from box 3b and the ICP declaration too. **Reports** → **VAT returns** then shows **Webshop sales missing from your VAT return**.

1. If you filed one of these periods outside WeldBooks, first set the **Tax lock date** on the entity to the end of that period.
2. Click **Add to the VAT return** and confirm. Each invoice or credit note goes into the period it is dated in. Your ledger stays the same. An invoice to an EU business without a VAT number gets the number the customer ordered with.
3. If you had already calculated the return of such a period, open it and click **Recalculate** in the **More actions** menu. For an ICP declaration, click **Calculate ICP** again.

WeldBooks does not change periods that are filed or locked. A sale to an EU business is also left out when the ICP declaration of its period is filed. It lists those documents below the message, so you can check whether the Belastingdienst needs a correction.

### Delete a return

A return that is not filed can be removed with **Delete** in the **More actions** menu. Only the calculation goes: your bookkeeping stays as it is, and you can calculate the period again.

---

## ICP declaration

When you made 0%-rated supplies to businesses in other EU countries, you also file the ICP declaration (EC sales list).

1. On **Reports** → **VAT returns**, find **EC sales list (ICP)**.
2. Click **Calculate ICP** and choose the period.
3. Check the customers and their totals.

Customers without a VAT number are left out, and WeldBooks tells you how many. Add their VAT number to the contact and calculate again.

Sales from your webshop to businesses in other EU countries are included too. WeldBooks uses the VAT number the customer ordered with, so you don't have to add it to the contact.

When your WeldSuite files through Digipoort, click **File** next to the declaration, and **Check status** later. Otherwise, enter the figures in Mijn Belastingdienst Zakelijk yourself. An ICP declaration that is not filed can be deleted.

---

## Small business scheme (KOR)

If your business uses the small business scheme (kleineondernemersregeling):

1. Go to **Settings** → **Bookkeeping & payroll**, open the entity and go to the **WeldBooks** tab.
2. Under **Small business scheme (KOR)**, turn on **This business uses the KOR**.
3. Enter the **Start date** from the letter of the Belastingdienst and click **Save**.

You can also switch the scheme on or off as of today with the **KOR** switch in the list of entities.

While the scheme is on:

- New invoices carry no VAT, whatever rate the product, template or hours came with. The exemption note is printed on the invoice, also on the PDF you e-mail.
- The VAT on your purchases is part of the cost.
- You don't calculate a VAT return, and **VAT returns** says so. A period that is only partly under the scheme still has one.

A credit note for an invoice from before the scheme keeps its VAT.

### The turnover limit

The scheme has a turnover limit of €20,000 per calendar year. The same card shows this year's turnover against it. The turnover comes from the invoices and credit notes booked in WeldBooks, without VAT. Sales you keep elsewhere count too, and the sale of business assets does not, so correct for those yourself. If the limit changes, or another one applies to you, enter it under **Turnover limit per calendar year**.

From 80% of the limit on, WeldBooks warns you on the card and on new invoices. The KOR ends with the invoice that passes the limit, so that invoice already carries VAT. The invoice form tells you when it happens: click **Charge VAT from** (the invoice date), choose the VAT rate of each line, and save. WeldBooks does not end the scheme by itself, and does not tell the Belastingdienst: report it there yourself.

---

## Small business scheme in other EU countries (EU-KOR)

With the EU-KOR you charge no VAT to consumers in the EU countries you registered for, as long as your turnover stays below each country's own limit and below €100,000 per calendar year in the whole EU. Every quarter you report your turnover per country to the Belastingdienst.

1. Register for the EU-KOR with the Belastingdienst.
2. Go to **Settings** → **Bookkeeping & payroll**, open the entity and go to the **WeldBooks** tab.
3. Under **Small business scheme in other EU countries (EU-KOR)**, enter the **Start date**.
4. Choose each country under **Add a country**, and enter its **Turnover limit** in euros. WeldBooks does not know these limits: they differ per country and can change.
5. Click **Save**.

From the start date, new invoices to customers without a VAT number in those countries start without VAT. The same card shows this year's turnover in the whole EU and per country, and warns from 80% of a limit on. Sales to consumers in other EU countries count as Dutch turnover until they pass €10,000 in a year. When you pass €100,000, the scheme ends at once: sign off with the Belastingdienst and enter the date under **Ended on**.

To send the quarterly statement, go to **Reports** → **VAT returns** → **EU-KOR turnover statement**, choose the quarter, and copy the turnover per country to the form of the Belastingdienst. It is due on the last day of the month after the quarter, also without turnover. It stays under **Important dates** on your home page until you click **Mark as filed**.

{% figure src="/images/help/weldbooks-eu-kor-statement.png" alt="The EU-KOR turnover statement of a quarter, with turnover for the Netherlands, Germany and France" caption="Turnover without VAT per country, ready to copy." /%}

---

## One-Stop Shop (OSS) for sales to consumers in the EU

Goods you send to consumers in other EU countries, and digital services you sell them, take the VAT of the customer's country once these sales are over €10,000 per calendar year for all countries together. Below that you charge Dutch VAT, unless you chose to register for the OSS (Unieregeling) earlier. With the OSS you declare the VAT of all those countries in one return per quarter, with the Belastingdienst.

### Set up the OSS

1. Register for the OSS with the Belastingdienst.
2. Go to **Settings** → **Bookkeeping & payroll**, open the entity and go to the **Registrations** tab. Add an **EU One-Stop Shop (OSS) number** with the date it starts on.

From that date, an invoice to a customer without a VAT number in another EU country starts with the VAT rate of that country. The **Tax rate** list of each line has the rates of the country, for goods and for services. Choose your own Dutch rate for a service that is not digital, such as an hour of advice: that keeps Dutch VAT.

### The €10,000 threshold

Without an OSS registration, **Reports** → **VAT returns** → **OSS return** shows this year's sales to consumers in other EU countries against the threshold. WeldBooks counts booked invoices to customers without a VAT number, without VAT. It counts every line, also services that the law leaves out, so the figure can be higher than what counts for you.

The invoice form warns you from 80% of the threshold on, and when an invoice passes it. You can still send the invoice.

### The OSS return

1. Go to **Reports** → **VAT returns** and click **OSS return**.
2. Choose the **Quarter**. The page opens on the last quarter that ended.
3. Check the turnover and VAT per country and rate, and click **Copy** to take the figures with you.
4. Enter them in the OSS return in Mijn Belastingdienst Zakelijk, and pay.
5. Click **Mark as filed**.

{% figure src="/images/help/weldbooks-oss-return.png" alt="The OSS return of a quarter, with turnover and VAT for Belgium, France and Germany and a change to an earlier quarter" caption="Turnover and VAT per country and rate, with changes to earlier quarters apart." /%}

The return is due on the last day of the month after the quarter, also when there is nothing to declare. Until you mark it as filed, it is listed under **Important dates** on your home page. WeldBooks does not send the return itself.

Credit notes and write-offs of sales from an earlier quarter are listed under **Changes to earlier quarters**, per country and quarter, because the return asks for them apart. These sales are not in your regular VAT return.

Sales in another currency are converted at the rate of the invoice, while the return asks for the ECB rate of the last day of the quarter. The page tells you when that applies.

---

## Write off bad debts

When a customer won't pay, use **Mark as uncollectible** on the invoice. The VAT on the unpaid part is deducted in the VAT return of the period you write it off in, as the Wet OB allows. See [Invoices and credit notes](/weldbooks/invoices#write-off-an-invoice-you-wont-be-paid-for).

---

## Download the audit file (XAF)

The Belastingdienst asks for an XAF 4.0 audit file during an audit. It is also a handy way to hand your books to an accountant who uses other software.

1. Go to **Settings** → **Bookkeeping & payroll**, open the entity and go to the **WeldBooks** tab.
2. Under **Auditfile (XAF 4.0)**, choose the year.
3. Click **Download auditfile**.

---

## Annual report for the KvK

A B.V. or N.V. deposits its annual report (jaarrekening) with the KvK. WeldBooks prepares it for micro and small companies from your ledger.

### Start the annual report

1. Go to **Accountant** → **Annual reports** and click **New annual report**.
2. Choose the **Financial year**. It is named for the calendar year it ends in.
3. Choose the **Company size**: **Micro** (only the totals of the balance sheet are published) or **Small** (the full balance sheet lines are published).
4. Click **Create**.

### Check the figures

The **Balance sheet** shows this year and the prior year, taken from the ledger. You can change a figure by hand. **Recalculate from the ledger** takes the figures from the ledger again and replaces what you changed by hand.

### Fill in the details for the KvK

Under **Details for the KvK**, fill in the **Legal form** (**B.V.** or **N.V.**), **KvK number**, **Registered office**, **Place**, **Postal code**, **Email address**, **Date of preparation**, **Profit appropriation** and the **Average number of employees** (required for small companies). Under **Adoption**, tick **The annual report was adopted by the general meeting** and fill in the **Date of adoption**. Click **Save**.

The report shows **Ready to file** when everything the KvK requires is filled in, or **Not ready to file yet** with what is missing.

### File it

- Click **Download XBRL** to get the file the KvK accepts.
- When your WeldSuite files through Digipoort, click **File with the KvK**. The annual report becomes public in the commercial register. Use **Check status** to see whether the KvK accepted it.
- If you deposited it yourself, for example in the KvK portal, click **Mark as filed**.

A draft annual report can be deleted and started again.

---

## Next steps

- [Get paid online and send reminders](/weldbooks/get-paid)
- [Ledger and closing](/weldbooks/ledger)
- [Work with your accountant](/weldbooks/accountant)
