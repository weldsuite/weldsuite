---
title: Get paid online and send reminders
description: Let customers pay invoices online through your own Mollie account, and remind the ones who pay late.
---

Every invoice you e-mail can carry an online link. Your customer opens the invoice there and pays it with iDEAL, Bancontact or card, and WeldBooks books the payment. Customers who don't pay on time get a reminder. {% .lead %}

---

## The online invoice page

When you send an invoice with **Include the online link** on, the e-mail links to a page on **pay.weldsuite.eu**. Your customer doesn't need an account. On that page they can:

- read the invoice and its status (**Paid**, **Partly paid**, **Overdue**),
- click **Download PDF** or **Print**,
- click **Pay now** to pay online, if you connected Mollie,
- see your bank details under **Pay by bank transfer**, to pay the usual way.

A quote sent with the link opens on the same site, where your customer can accept it. See [Quotes, recurring invoices and time](/weldbooks/quotes-and-recurring).

### Manage the link

The **Online link** card on the invoice shows whether the link works. Click **Copy link** to share it another way. Click **Revoke link** to make it stop working, for example when you sent it to the wrong person. Sending the invoice again makes a new link.

The link is made the first time you send the invoice. The invoice shows **Viewed online** each time your customer opens it.

---

## Connect Mollie for online payments

Online payments go to your own Mollie account, and from there to your bank. You need a Mollie account first.

1. Go to **Settings** → **Bookkeeping & payroll**, open the entity and go to the **WeldBooks** tab.
2. Under **Online payments**, click **Connect Mollie**.
3. Confirm it is you with your second factor.
4. Sign in at Mollie and allow WeldSuite to create payments and read your payouts.

You come back to WeldBooks with **Mollie is connected**. From now on, **Pay now** shows on the online invoice page.

If connecting through Mollie isn't offered, click **Use an API key instead**. In Mollie, open **Developers** → **API keys** and copy the live key (it starts with `live_`). Paste it in **Mollie API key** and click **Connect with API key**. With an API key, payouts and fees are not read from Mollie, so you book them yourself.

{% callout title="Test first" %}
A Mollie test key starts with `test_`. It lets you try a payment without real money. The entity then shows **Test mode**, and invoices paid that way are not real payments. Switch to a live key or connect through Mollie before you invoice real customers.
{% /callout %}

### Choose the payment methods

Under **Payment methods**, tick the methods customers can choose, such as **iDEAL**, **Bancontact** and **Card**, and click **Save methods**. Only methods that are switched on in your Mollie profile are listed.

### How online payments are booked

- When a customer pays, the payment is booked on the invoice and the invoice shows **Paid with** and the method.
- The money is first booked on a **Mollie money account** in your bank accounts. WeldBooks makes this account when the first payment comes in.
- When Mollie pays out to your bank, the payout and Mollie's fees are booked for you. Click **Sync payouts now** to fetch them straight away.

To stop taking payments, click **Disconnect**. Invoices that are already paid stay paid, and the Mollie account stays in your books.

---

## Set up payment reminders

1. Go to **Settings** → **Bookkeeping & payroll**, open the entity and go to the **WeldBooks** tab.
2. Under **Payment reminders**, turn on **Send payment reminders**.
3. For each step (**Reminder 1**, **Reminder 2** and so on), set:
   - **Days after the due date**,
   - **How**: **Send automatically**, or **Ask me in To process** to check each one before it goes,
   - the **E-mail text** to use.
4. Tick **This is the final notice** on the last step.
5. Click **Save reminders**.

Each step must come later than the one before it. When reminders are off, nothing is sent and no reminder is suggested.

The texts of the reminders are under **E-mail texts** on the same tab, as **Reminder 1** to **Reminder 3**.

### Collection costs in the Netherlands

For a Dutch entity, the final notice can add the statutory collection costs (WIK) and interest.

- Turn on **Add collection costs to the final notice**.
- Turn on **Also add statutory interest** to add interest as well, and check the **Commercial interest, % a year** and the **Statutory interest for consumers, % a year**.

Business customers can be charged collection costs and commercial interest right away. Consumers only after a notice of 14 days: the first notice only announces the costs. This is off unless you switch it on.

---

## Reminders on one invoice

The **Reminders** card on an invoice shows which reminder was last sent and when the next one is due.

- Click **Send reminder now** to send the next reminder straight away.
- Click **Pause reminders** to stop them for this invoice, for example while you agree on a payment plan. Click **Resume reminders** to start again.

To stop reminders for every invoice of one customer, open the contact and turn on **Pause reminders** under **Defaults**. It applies to the selected entity only. See [Contacts](/weldbooks/contacts).

### Send several reminders at once

On the **Invoices** list, select the overdue invoices and click the button that shows the count, for example **Send 3 reminders**. Each customer gets one e-mail per reminder, listing all their overdue invoices. Invoices without an e-mail address on the contact are skipped, and the summary tells you why.

---

## Next steps

- [Invoices and credit notes](/weldbooks/invoices)
- [Bank accounts and transactions](/weldbooks/banking)
- [Overview and To process](/weldbooks/to-process)
