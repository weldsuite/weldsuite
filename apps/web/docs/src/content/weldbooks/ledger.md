---
title: Ledger and closing
description: Manage your ledger accounts, post journal entries, close fiscal periods and lock the books so nothing changes after you report.
---

Everything you do in WeldBooks ends up in the ledger as a journal entry: invoices, bills, payments and bank lines post their own. This guide covers the books themselves, under **Accountant** in the sidebar. {% .lead %}

---

## Who sees the Accountant menu

The **Accountant** group in the sidebar holds **Questions**, **Journal entries**, **Ledger accounts**, **Fiscal periods**, **Trial balance**, **Annual reports** (Dutch entities), **Fixed assets** and **Payroll**.

For members who can't create journal entries, the group starts collapsed, so their menu stays short. They can still open it, and WeldBooks remembers whether it was open.

---

## Ledger accounts

Go to **Accountant** → **Ledger accounts**. The chart of accounts is grouped into **Assets**, **Liabilities**, **Equity**, **Revenue** and **Expenses**, with the balance of each account. Use the **Type** filter to see one group.

### Add an account

1. Click **New account**.
2. Fill in the **Account code** and **Account name**, and optionally a **Description**.
3. Choose the **Account type** and, if you like, a **Sub type**.
4. Choose the **Normal side**: **Debit** for assets and expenses, **Credit** for liabilities, equity and revenue.
5. Click **Create account**.

Keep to the numbering of the chart you have, so new accounts sit next to the ones they belong with.

### Look at an account

Click an account to open it. The **Transactions** tab lists what was booked on it, newest first. For a running balance, open the account in the **General ledger** report.

An account you no longer use can be switched off with **Deactivate**. It no longer appears in pickers, but its history stays in the books and reports. **Reactivate** brings it back. Accounts WeldBooks needs itself, such as the receivables and VAT accounts, can't be deactivated.

---

## Journal entries

Go to **Accountant** → **Journal entries** to see every entry with its **Date**, **Reference**, **Description**, **Debit**, **Credit**, **Status** and **Source**. The source tells you where an entry came from: **Manual entry**, an invoice, a payment, a bank transaction and so on.

### Post a journal entry

Use a journal entry for what has no document of its own: opening balances, depreciation you calculated yourself, corrections from your accountant, accruals.

1. Click **New entry**.
2. Under **Entry details**, set the **Date**, an optional **Reference** and a **Description**.
3. Under **Journal lines**, add a line per account: choose the **Account**, describe the line, and fill in **Debit** or **Credit**. Click **Add line** for more.
4. Check the **Totals**. Debit and credit must be equal; until they are, WeldBooks shows the difference.
5. Click **Create entry**. The entry is saved as a draft and nothing is booked yet.
6. Open the draft and click **Post entry**.

A posted entry can't be changed or deleted. To undo it, click **Reverse**: WeldBooks posts a counter-entry dated today that cancels every line, and marks the original as **Reversed**. A draft you don't need can be removed with **Delete draft**.

---

## Fiscal periods

Go to **Accountant** → **Fiscal periods** to see the periods of a fiscal year, as the entity's fiscal year is set up. A fiscal year is named for the calendar year it ends in.

### Create the periods

1. Choose the **Fiscal year**.
2. Tick **Also create quarters** and **Also create the whole year** if you want those as well.
3. Click the button that creates the missing periods, for example **Create 12 missing periods**. When nothing is missing, it shows **All periods exist**.

### Close a period

When a month is done, close it so nothing dated in it can be booked, changed or deleted by accident.

1. Click **Close** next to the period.
2. Confirm.

You can **Reopen** a closed period later. Closing and reopening are recorded in the audit log. A period covered by a lock date shows **Locked**.

---

## Lock dates

Lock dates stop changes to the books up to a date, for example after you filed a VAT return or after your accountant closed the year. Set them on the entity: go to **Settings** → **Bookkeeping & payroll**, open the entity, and find **Lock dates** on the **Details** tab.

| Lock date | What it locks |
| --- | --- |
| **Sales lock date** | Invoices and credit notes |
| **Purchase lock date** | Bills |
| **Tax lock date** | Anything that changes a tax return |
| **Period lock date** | Every entry, for everyone without an exception |
| **Hard lock date** | Everything, with no exceptions. It can only move forward. |

Fill in the dates and click **Save lock dates**.

WeldBooks suggests a date: **You can lock up to** shows the latest date with nothing left to process before it, and **Use this date** fills it in. If something holds the date back, such as an old bank line or a draft invoice, it is listed under **Blocked by**.

{% callout title="The hard lock date can't be undone" type="warning" %}
Nothing dated on or before the hard lock date can ever be changed again, by anyone. Set it only for years that are final.
{% /callout %}

### Let someone book into a locked period

Sometimes a correction has to go into a locked period. Instead of moving the lock date back, add an exception:

1. Under **Lock exceptions**, click **Add exception**.
2. Choose the **Lock**, and a **Member** or **Everyone**.
3. Set when it **Expires**, at most 30 days from now.
4. Give a **Reason**.
5. Click **Add exception**.

Every exception is logged. Click **Revoke** to end one early. The hard lock date allows no exceptions.

---

## Fixed assets and payroll

Under **Accountant** you also find:

- **Fixed assets**: equipment, vehicles and property you depreciate over time. Add an asset, or turn a line on a bill into one, then click **Run depreciation** to post the depreciation.
- **Payroll**: import processed payrolls into the ledger from a CSV file.

Both work for every country. Their guides, [Fixed assets](/weldbooks/us/fixed-assets) and [Payroll import](/weldbooks/us/payroll-import), are written for US companies: the tax depreciation books in them are US only.

---

## Next steps

- [Reports](/weldbooks/financial-reports)
- [Work with your accountant](/weldbooks/accountant)
- [Dutch VAT and annual reports](/weldbooks/netherlands)
