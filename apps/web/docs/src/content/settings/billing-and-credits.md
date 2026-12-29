---
title: Plans, billing and credits
description: Choose a plan, add seats, buy credits for AI and other services, set up auto top-up, and manage payment methods and invoices.
---

**Settings** → **Plans** is where you choose what you pay for, and **Settings** → **Billing** is where you see what you use and how you pay. {% .lead %}

The workspace owner changes the plan and payment details. Admins can view the **Billing** page.

{% figure src="/images/help/settings-billing.png" alt="Settings Billing page with the current plan, the seats in use with Manage seats, the credit balance with Top up, and the first monthly allowances" caption="Billing shows your plan, the seats and credits you have, and what you used this month." /%}

---

## Plans

Open **Settings** → **Plans** to see the plans side by side.

1. Choose **Monthly** or **Annual** billing. Annual billing shows how much you save.
2. Click **Upgrade** or **Downgrade** on the plan you want. For Enterprise, use **Contact sales**.
3. Check the **Change summary** and click **Continue to checkout**.

Payments go through Mollie, a European payment provider. Prices exclude VAT; VAT is added based on your billing details.

Some changes take effect later, for example a downgrade at the end of the period you already paid for. The page shows the date. If your workspace uses more than the new plan allows, WeldSuite lists what to reduce first. A phone number you pay for has to be released before you move to a plan without WeldCall. If the new plan does not include an app you have installed, WeldSuite names it and asks whether to change the plan anyway; the app is then locked, and its data is kept.

A new workspace starts with a 14-day free trial. See [Start your free trial](/getting-started#start-your-free-trial).

The Free plan is no longer offered. A workspace that is already on Free keeps it and sees it on the **Plans** page as its current plan.

---

## Seats

Each member of the workspace uses a seat.

1. Open **Settings** → **Billing**.
2. Under **Usage**, click **Manage seats** next to **Seats**.
3. Set the number of seats and click **Update seats**.

When all seats are in use, you can't invite anyone until you add a seat or remove a member.

---

## Extra members and storage

Some plans offer extras, which you pay for every month: extra members on Family, and 100 GB or 500 GB of extra storage. If your plan has them, they are on the **Billing** page.

1. Open **Settings** → **Billing**.
2. Under **Extras**, click **Add** or **Change** next to the extra.
3. Set the number. The dialog shows what you pay today and what it costs a month. Prices include VAT on a plan for private use; on a plan for work, VAT is added.
4. Click the button with the price.

You pay for the rest of the month at once, and then every month with your plan. If you have a yearly plan, extras are still billed every month. You can add extras once your free trial is over and the first payment is made.

To end an extra, lower the number. It ends at the end of the month you paid. On a plan for private use, an extra you ordered less than 14 days ago ends at once and you get your money back. Nothing is deleted. If you use more storage than you have left, you can't add files until you make room. Remove the people who use an extra place before you end it.

### What counts as storage

Files in WeldDrive, WeldPhotos, projects and chat count, and so do mail and its attachments, call recordings, WeldDesk attachments, WeldBooks documents, expense receipts, WeldSocial media, WeldSign documents, files sent in through forms and your web shop's own sites. What is in the trash counts until you empty it.

On a plan for work, owners and admins get an email and a notification when an upload brings the storage to 80%, and again at 95%. Once it is full, you can't upload new files, but nothing is deleted and mail keeps arriving.

---

## Credits

Your credit balance pays for AI features, calls and social posting. It's one balance for all of them. One credit is €0.01, before VAT, and the **Billing** page shows what your balance is worth next to the number of credits.

- **Credits included in your plan**: paid plans include credits for each seat, every billing period. They don't carry over to the next period.
- **Credits you buy**: these never expire.

WeldSuite uses your plan's credits first, then the ones you bought. Your balance shows under **Usage** on the **Billing** page and at the bottom of the sidebar.

### Buy credits

1. Open **Settings** → **Billing**.
2. Under **Usage**, click **Top up** next to **Credits**.
3. Enter the number of **Credits to buy**. The dialog shows the allowed range and the price per credit.
4. Click the button with the number of credits and the price, and complete the payment.

The credits are added as soon as the payment is confirmed.

### Auto top-up

Auto top-up buys credits for you when the balance runs low, so AI and calls keep working.

1. On the **Billing** page, go to **Auto top-up**.
2. Switch on **Top up automatically**.
3. Set **Top up when the balance drops below** and the number of **Credits to buy**.

Auto top-up runs at most once a day and is charged to the payment method of your plan, so add a payment method first. If a charge fails, auto top-up switches itself off; check the payment method and switch it on again.

### AI and credits

AI features run on Mistral in the EU by default and are charged to your credits. If you use your own key for an AI provider, those calls are counted but not charged. See [AI and services outside the EU](/settings/ai).

Two things have a fixed price: a web search by an agent costs 3 credits, and transcribing a meeting costs 1 credit per minute. An agent can't search the web when your balance can't pay for it.

---

## Monthly allowances

**Monthly allowances** on the **Billing** page shows what your workspace used this month of each counted feature, and the date each one starts again:

| Feature | What counts as one |
| --- | --- |
| **Workflow runs** | A WeldConnect workflow that runs, or a contact added to a CRM sequence |
| **Signature requests** | A document sent for signing |
| **Emails sent** | A recipient of an email you send. WeldSuite's own notifications don't count |
| **Campaign emails** | A person a WeldBound campaign is sent to |
| **Form responses** | A completed form |
| **Meeting transcription minutes** | A minute of a meeting that is transcribed |
| **Meeting recording minutes** | A minute of a meeting that is recorded |
| **Call minutes** | A minute of a call in the app, an incoming call, or a call to a number at the standard rate. A started minute counts as a whole one |
| **Agent browser minutes** | A minute in which an agent uses its browser |
| **Webhook deliveries** | An attempt to deliver an event to one of your webhooks |
| **Secret reads** | A secret revealed or exported from a WeldPass project |

{% figure src="/images/help/settings-monthly-allowances.png" alt="Monthly allowances with a row per feature: 8,420 of 30,000 workflow runs, 46 of 200 signature requests, and minutes without a limit, each with a note that it is only counted" caption="Each feature shows what you used and, where your plan has a limit, how much is included. The numbers here are an example." /%}

An allowance per user is shared: what one person doesn't use, a colleague can.

Under each feature the page says how it works on your plan:

- **Counted only**: nothing is charged or stopped for it yet.
- **Paid from your credits, as before**: calls and transcripts have their own price per minute, which is taken from your credits.
- Otherwise the allowance applies. When you reach it, WeldSuite tells you. Depending on your plan, use past the allowance either stops until the next month or is charged in credits; the page shows which.

---

## Payment methods

Under **Payment methods** you see the cards and bank accounts that pay for your subscription.

- **Add method** takes you to Mollie to confirm a card or a SEPA direct debit. Your card and bank details stay with Mollie; WeldSuite never stores them.
- The **Primary** method is charged first. Use **Set as primary** to change it.
- To remove a method, first set another one as primary.

If a payment fails, the **Billing** page shows **Payment overdue** with a **Pay now** button. If your plan renews and there is no payment method, add one before the date shown to keep your plan.

---

## Billing details and invoices

- **Billing details** holds your **Company name**, **VAT number** and address. They appear on your invoices. Click **Update billing details** to change them. With a valid EU VAT number, your business may pay no VAT through reverse charge.
- **History** lists your invoices with their **Reference**, **Total**, **Date** and whether they are **Paid**. Click an invoice to open it.

---

## Phone numbers and domains

The **Billing** page also lists the **Phone numbers** and **Domains** your workspace pays for, with their details. Phone numbers are part of your plan's monthly payment and invoice; the calls you make with them are paid from your credits. Manage them in [WeldCall](/weldcall) and [WeldHost](/weldhost).

---

## Cancel your subscription

Click **Cancel subscription** at the bottom of the **Billing** page and confirm. Your plan stays active until the end of the current billing period. Until then, **Reactivate subscription** undoes the cancellation.

To delete the workspace and all its data, see [Delete the workspace](/settings/workspace-details#delete-the-workspace).

---

## Next steps

- [AI and services outside the EU](/settings/ai)
- [Team and permissions](/settings/team-and-permissions)
- [Workspace details and branding](/settings/workspace-details)
