---
title: India and Brazil
description: What WeldBooks adds for Indian and Brazilian companies, from GST and the GST worksheet to tax regimes, NF-e and the monthly apuração.
---

Indian and Brazilian entities work like every other entity in WeldBooks, with the taxes of their country on top. This guide covers what is different. {% .lead %}

---

## India

### Set up the entity

When you create the entity, choose **India (IN)** as the **Jurisdiction** and fill in your **GSTIN**. The **Business address** matters more than elsewhere: it is printed on every invoice and is your place of supply, and an invoice can't be finalized without it.

### GST on invoices

Each invoice line gets an **HSN/SAC** code: an HSN code for goods or a SAC code for services, of 4 to 8 digits. It is printed on the tax invoice.

The **Place of supply** decides how GST is split:

- in your own state, as CGST plus SGST (or UTGST),
- in another state, as IGST,
- **Outside India (96)**, as an export.

It is **Automatic** by default: WeldBooks follows the customer's GSTIN, then the state in the customer's address. If neither is known, choose the place of supply yourself. Without it, the invoice can't be finalized. The **GST split** on the invoice shows each part with its rate.

### The GST return worksheet

Go to **Reports** → **GST Returns**. Choose the period with **From** and **To**, or **This month**, **Last month** or **This quarter**. The worksheet has three tabs:

| Tab | What it shows |
| --- | --- |
| **GSTR-3B summary** | Outward supplies, input tax credit and the tax to pay in cash |
| **GSTR-1 outward supplies** | Your invoices and credit notes, by customer and rate |
| **HSN/SAC summary** | Totals per HSN or SAC code |

The worksheet is worked out from your tax ledger so you can check the figures. Nothing is filed from WeldBooks: you file on the GST portal yourself.

---

## Brazil

### Set up the entity

A Brazilian company needs more details than a name. In the new entity dialog, choose **Brazil (BR)** and click **Set up Brazilian entity**. The full form asks for:

- the legal form and the **Tax regime**: **MEI (Simei)**, **Simples Nacional**, **Lucro Presumido** or **Lucro Real**. For Simples Nacional, also the annex,
- the **CNPJ** and the **Inscrição Estadual (IE)**,
- the municipality and ISS,
- your bank (**Agência**, **Conta**) and Pix key.

Creating it adds the Brazilian chart of accounts and the tax profiles of your regime. The regime decides which taxes are itemised on invoices and which return is worked out each month. If you change the regime later, documents already issued keep their taxes.

### Issue NF-e and NFS-e

WeldBooks issues electronic fiscal documents through Focus NFe. You need an account there.

1. Go to **Settings** → **Bookkeeping & payroll**, open the entity and go to the **WeldBooks** tab.
2. Under **Electronic fiscal documents (Focus NFe)**, choose the **Environment**: start with **Test (homologação)**, and switch to **Production (produção)** for real documents.
3. Paste the **Company token** from Focus NFe and click **Save**.
4. Finalize an invoice, then click **Issue NF-e / NFS-e** on it.

The document shows **Processing** until the tax authority answers, then **Authorized** or **Rejected**. With a Pix key on the entity, a Pix QR code for the amount is printed on the invoice PDF, so your customer can pay with their bank app.

### Received NF-e

Go to **Purchases** → **Received NF-e** to see the NF-e your suppliers issued to your CNPJ.

1. Click **Fetch from Focus NFe**, or **Upload XML** for a file you received.
2. Confirm the receipt with the tax authority, for example with **Acknowledge (ciência)** or **Confirm the operation**.
3. Click **Create bill**. A draft bill is made with the NF-e's items, taxes and payment terms, and the supplier is matched by CNPJ. Check it before you approve it.

An NF-e you don't need can be marked with **Ignore**.

### The monthly apuração

Go to **Reports** → **Taxes (apuração)** and pick the month. WeldBooks works out what you owe from your tax ledger: the DAS, or ISS, ICMS, IPI, PIS and COFINS, plus the withholdings to pay over, each with its due date.

Check the figures, then click **Book** to record the month as a tax return and post the journal entry that moves the taxes to the tax payable accounts. Nothing is filed or paid from WeldBooks.

### SPED ECD export

Your contador needs the digital bookkeeping file (ECD) of each year.

1. On **Taxes (apuração)**, click **Export SPED ECD**. You also find it on the entity's **WeldBooks** tab.
2. Fill in the **Year**, the details of the **Contador** and the **Legal representative**.
3. Click **Download ECD**.

Your contador imports the file into the PGE, signs it and transmits it.

---

## Next steps

- [Set up WeldBooks](/weldbooks/get-started)
- [Invoices and credit notes](/weldbooks/invoices)
- [Reports](/weldbooks/financial-reports)
