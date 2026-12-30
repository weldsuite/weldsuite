---
title: Purchases
description: Collect purchase invoices and receipts in your inbox, check what WeldBooks read from them, approve bills and pay them with one SEPA file.
---

Purchase invoices and receipts come into one inbox, by e-mail or by dropping the file. WeldBooks reads each one, you check and save it, and it is booked as a bill or a receipt, already linked to its payment when it can find it. {% .lead %}

---

## Get documents into the inbox

Go to **Purchases** → **Inbox**. There are two ways in:

- **Drop or upload**: drag PDF, JPG, PNG or WebP files onto the page, or click **Upload invoice**.
- **E-mail**: send or forward invoices and receipts to the inbox address shown at the top. Each attachment becomes a document. Click **Copy address** to copy it.

### Set up the inbox address

If the page shows **No inbox address yet**, click **Set up the address**. This opens the entity's **WeldBooks** tab in **Settings** → **Bookkeeping & payroll**.

1. Under **Inbox address**, type the **E-mail address**.
2. Click **Save address**.

Mail for this address has to arrive at WeldSuite, so use an address on a domain whose mail WeldSuite receives. See [WeldMail](/weldmail). You can then have suppliers send their invoices there, or forward them from another mailbox.

Each entity can have its own address, so documents land in the books of the right company.

---

## How documents are read

Each document is read by WeldAgent as soon as it arrives: supplier, invoice number, dates, currency and lines. Reading a document uses AI credits from your workspace. Without enough credits, top up and try again, or fill the document in by hand.

| Status | What it means |
| --- | --- |
| **Pending** | Waiting to be read |
| **Processing** | Being read |
| **Review** | Read and ready for you to check |
| **Processed** | Booked |
| **Linked** | Booked and linked to its bank line |
| **Rejected** | Marked as not for the books |
| **Failed** | Could not be read. Check it and fill it in by hand. |

---

## Check a document

Click a document, or **Check** in **To process**. The **Check document** screen shows the original on one side and the booking on the other.

1. Under **What is this?**, choose **Purchase invoice**, **Receipt**, **Credit note** or **Not for the books**.
2. Check the **Supplier**. A **Known supplier** is matched from the document. If it's new, click **New supplier from this document** to add it with the name, VAT number and IBAN from the document.
3. Check the **Invoice number**, **Date**, **Due date** and **Currency**.
4. Check the **Lines**: **Description**, **Category**, **VAT**, **Project** and **Amount, VAT included**. For a supplier you booked before, the category and VAT are taken from its last bills. The lines must add up to the document total.
5. Under **Paid with**, choose how it was paid:
   - a bank line WeldBooks found, marked **Sure match** or **Possible match**,
   - **Not paid yet**: it stays open and links itself when its bank line arrives,
   - **Cash**, or **Paid privately** when you paid it from your own account.
6. Click **Save and next**, or press Enter. The next document opens.

If WeldBooks thinks the document is already in your books, it says **This may already be in your books** and shows the bill or document it matches. To throw a document out, click **Reject**. It stays out of your books.

---

## Enter a bill by hand

1. Go to **Purchases** → **Bills & receipts** and click **New bill**.
2. Choose the **Supplier** and fill in the **Supplier invoice number**, **Issue date** and **Due date**.
3. Add the lines with **Description**, **Qty**, **Unit price**, **Tax rate** and the expense **Account**.
4. Click **Create bill**.

---

## Approve or reject a bill

A new bill waits for approval. Open it to see the approval bar.

- Click **Approve** to book the bill in the ledger. After that it can't be edited; a correction needs a credit note.
- Click **Reject** and give a **Reason** if the bill isn't right.

The **Bills to approve** card in **To process** lists every bill that waits. A draft bill you don't need can be removed with **Delete draft**.

### Find bills

Filter the **Bills & receipts** list by status, or use the **Show** filter for **Open** bills or bills **Due this week or overdue**.

---

## Pay bills with a SEPA file

Pay several suppliers at once by uploading one file in your bank's business portal.

1. Go to **Purchases** → **Pay bills**. The list shows approved euro bills that still have a balance.
2. Tick the bills to pay. The total shows at the bottom.
3. Choose the account to **Pay from**. It must be a euro bank account with an IBAN.
4. Set the **Execution date**.
5. Click **Create the SEPA file**, then **Download the SEPA file**.
6. Upload the file in your bank's business portal.

A supplier without an IBAN is left out of the file, and WeldBooks tells you which ones. Add the IBAN to the contact and pay them next.

The bills in the file show **Payment pending**. Each one is marked paid when its bank line arrives and is matched. Under **SEPA files** you can download a file again or **Cancel** it, which makes its bills payable again. If you already uploaded the file, stop it at your bank too.

If your company asks a second person for large payments, a file with such a payment shows **Waiting for a second yes**. You can download it once a colleague has approved it. See [Pay this week's bills](/weldbooks/today#pay-this-week-s-bills).

### Record a payment by hand

Open an approved bill and click **Record payment** to record a payment you made another way. The **Payments** tab lists every payment of the bill.

---

## Next steps

- [Bank accounts and transactions](/weldbooks/banking)
- [Contacts](/weldbooks/contacts)
- [Overview and To process](/weldbooks/to-process)
