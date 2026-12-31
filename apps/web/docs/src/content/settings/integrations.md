---
title: Integrations
description: Connect WeldSuite to the other apps you use, from store and accounting connectors to the apps your workflows post to.
screenshots_todo:
  - file: settings-integrations-page.png
    shows: Settings → Integrations with the category list on the left and cards for Moneybird, Slack, Gmail and Google Sheets, at least one showing Connected
---

**Settings** → **Integrations** is where you connect WeldSuite to other apps. Connections belong to the workspace, and they work whichever WeldSuite apps you have installed. {% .lead %}

---

## Open Integrations

Go to **Settings** → **Integrations**. The apps are grouped by category, and a card shows **Connected** once its app is connected. Click a card to open its page, where you connect, test and disconnect it.

---

## What you can connect

| Category | Apps | What the connection does |
| --- | --- | --- |
| **E-Commerce** | WooCommerce, Shopify | Imports products, orders and customers. Updates arrive over webhooks. |
| **Accounting** | Moneybird, Exact Online | Imports into WeldBooks. Moneybird can also receive records from WeldBooks. See [Connectors](#connectors). |
| **Warehouse** | Picqer | Syncs products, stock, orders, pick lists and purchases both ways. |
| **ERP** | Odoo | Feeds WeldStash replenishment and sends reorders back as requests for quotation. |
| **Communication**, **Productivity**, **Calendar** | Slack, Gmail, Google Sheets, Google Calendar | Lets workflow steps use the app. See [Connect apps to workflows](/weldconnect/connect-apps). |
| **Calendar** | Outlook Calendar | Syncs your events with WeldCalendar both ways. See [Outlook Calendar](#outlook-calendar). |
| **AI** | MCP servers | Gives WeldAgent's AI agents access to your own tools. |
| **CRM** | HubSpot | Imports companies, contacts and deals into WeldCRM. See [HubSpot](#hubspot). |

Syncing contacts with other CRMs (Attio, Salesforce), Discord and GitHub are not available on weldsuite.eu yet.

---

## Connect an app

How you connect depends on the app:

- **Sign in at the app**: Moneybird, Exact Online, WooCommerce, Slack, Gmail, Google Sheets, Google Calendar, Outlook Calendar and HubSpot. Click **Connect**, sign in at the app and allow the access it asks for. You come back to the app's page in **Settings** → **Integrations**.
- **Paste a key**: Shopify, Picqer and Odoo. Click **Connect** and paste the values from your account at the app, for example Shopify's custom app credentials or Picqer's subdomain and API key. WeldSuite stores them encrypted and never shows them again.

Once an app is connected, **Test** checks the connection and **Disconnect** removes it. Disconnecting a connector keeps the records it imported.

### Slack and Google Calendar

On weldsuite.eu, Slack and Google Calendar connect for **Workflow actions**: workflows can post Slack messages and create calendar events. Turning Slack conversations into WeldDesk tickets and syncing Google calendars are not available yet.

### Outlook Calendar

Outlook Calendar syncs your calendar in Microsoft 365 or Outlook.com with WeldCalendar. Each person connects their own account, and WeldSuite uses the default calendar of that account.

1. Microsoft is outside the EU, so a workspace admin first switches **Microsoft** on under **Settings** → **Services outside the EU**.
2. Go to **Settings** → **Integrations** → **Outlook Calendar** and click **Connect with Outlook**.
3. Sign in at Microsoft and allow the access it asks for. Some companies let only their Microsoft 365 administrator approve new apps.

- **From Outlook**: events from the last 30 days up to a year ahead show up in a calendar called **Outlook** in WeldCalendar. A repeating event shows up as its separate occurrences. Changes arrive within minutes.
- **To Outlook**: events you organize in WeldCalendar are added to your Outlook calendar, and later changes follow.
- **Guests** of a WeldCalendar event are not sent to Outlook, because Outlook would invite them a second time.
- **Disconnect** stops the sync. The events you already have stay in WeldSuite.

If Outlook Calendar is not in the list, your WeldSuite does not offer it yet.

### HubSpot

HubSpot brings your companies, contacts and deals into WeldCRM, so you can move over from HubSpot or work next to it. You need a HubSpot account that is allowed to install apps.

1. HubSpot is outside the EU, so a workspace admin first switches **HubSpot** on under **Settings** → **Services outside the EU**.
2. Go to **Settings** → **Integrations** → **HubSpot** and click **Connect HubSpot**.
3. Choose your HubSpot account and allow the access it asks for. The first import starts right away.

- **What comes in**: companies, contacts with the companies they belong to, and deals with their company, contact, amount and stage. Each deal pipeline of HubSpot becomes a pipeline in WeldCRM with **(HubSpot)** after its name.
- **What you already have**: a company with the same website or a contact with the same email address is not added twice. WeldSuite only fills in its empty fields.
- **Changes in HubSpot** arrive within minutes and replace those fields in WeldCRM. A field that is empty in HubSpot never clears one in WeldCRM.
- **Deleted records**: a record you delete in HubSpot stays in WeldCRM, and one you delete in WeldCRM does not come back.
- **To HubSpot**: nothing. Changes in WeldCRM stay in WeldCRM.
- The person who connects HubSpot becomes the owner of the imported deals.
- Under **Sync Settings** you choose what comes in and how often WeldSuite reads everything again. **Disconnect** stops the import and keeps the records.

If HubSpot is not in the list, your WeldSuite does not offer it yet.

---

## Connectors

Connectors import live data from Shopify, WooCommerce, Moneybird, Exact Online, Picqer and Odoo. After the first import, most apps push changes over webhooks, and a periodic catch-up fills any gaps. WeldSuite checks Exact Online and Odoo for changes about every 15 minutes.

- **Shopify and WooCommerce**: products, orders and customers.
- **Moneybird**: contacts, sales invoices, products and purchase invoices into WeldBooks. Moneybird stays the book of record: imported invoices and bills do not post to the WeldSuite ledger.
  - **Live updates**: changes you make in Moneybird show up in WeldSuite within seconds. The connection's **Settings** tab shows whether live updates are **On** or **Off**. If they are off, click **Turn on live updates**; WeldSuite also sets them up again on its own within a few hours.
  - **Sending to Moneybird**: for contacts, products, sales invoices and bills you can set the direction per object to **Two-way** or **One-way (out to store)**. Only records you make in WeldBooks after switching an object on are created in Moneybird; your existing history is not copied. Records that came from Moneybird are updated in place when you change them in WeldBooks. Invoices made in WeldBooks go to Moneybird once they are sent, as external sales invoices that keep the WeldBooks number (Moneybird does not email them), and bills go once they are approved. Moneybird does not allow sent invoices to be edited, so a sent invoice can only be credited in Moneybird. Choose the revenue ledger (invoices and products) and the expense ledger (bills) in the push settings.
  - **Bank accounts and bank transactions** always come from Moneybird: bank data arrives through the bank feed there, so these two objects cannot be sent. When you reconcile a bank line in WeldBooks, Moneybird receives it as the payment's bank link.
- **Exact Online**: customers and suppliers, sales invoices and purchase invoices into WeldBooks, with what has been paid. It works with the Dutch Exact Online (start.exactonline.nl).
  - Exact Online stays the book of record: imported invoices and bills do not post to the WeldSuite ledger, and WeldSuite never changes anything in Exact Online.
  - If you can open more than one administration in Exact Online, you pick one after signing in.
  - Products, bank transactions and the PDF files of invoices are not imported.
  - An invoice you delete in Exact Online stays in WeldBooks until you remove it there.
- **Picqer**: products, stock, warehouses, orders, pick lists and purchases, both ways.
- **Odoo**: products, suppliers, stock, purchase orders and sales history for WeldStash replenishment.

---

## Permissions

To connect, change or disconnect an app you need the integration permissions (**Connect integrations**, **Edit integrations**, **Disconnect integrations**). Ask a workspace admin if you don't see the buttons; see [Team and permissions](/settings/team-and-permissions).

---

## Apps outside the EU

Cards for apps that keep your data outside the EU, such as Shopify, Slack and the Google apps, are labelled **Leaves the EU**. An owner or admin has to switch the service on under **Settings** → **Services outside the EU** before anyone can connect it. See [AI and services outside the EU](/settings/ai#services-outside-the-eu).

---

## Next steps

- [Connect apps to workflows](/weldconnect/connect-apps)
- [Webhooks](/settings/webhooks)
- [AI and services outside the EU](/settings/ai)
