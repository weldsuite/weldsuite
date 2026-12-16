---
title: AI and services outside the EU
description: Choose which AI providers your workspace uses, see what AI costs, and decide which services outside the EU your workspace may use.
---

WeldSuite keeps your data in the EU. AI runs on Mistral in the EU by default, and every service outside the EU stays off until an owner or admin switches it on. {% .lead %}

Owners and admins manage both pages. Other members can see which AI provider each feature uses.

---

## How AI works in WeldSuite

AI features across the apps, such as drafting emails in WeldMail, translating in WeldDesk, building forms in WeldForms, reading documents in WeldBooks and the WeldAgent assistant, all go through the same AI settings.

- **Mistral**, from Mistral AI in France, is the default. It processes everything in the EU.
- AI use is paid with your workspace's credits. See [Plans, billing and credits](/settings/billing-and-credits#credits).
- You can allow other providers per workspace and choose per feature which one runs.

---

## Choose your AI providers

Open **Settings** → **AI**. Under **Providers** you see:

| Provider | Company | Where |
| --- | --- | --- |
| **Mistral** | Mistral AI (France) | Processed in the EU, the default |
| **Claude** | Anthropic (United States) | Outside the EU |
| **ChatGPT** | OpenAI (United States) | Outside the EU |

Other providers are off until you switch them on. To allow one:

1. Switch on **Allow** for the provider, for example **Allow Claude**.
2. Read the **Allow Claude?** dialog: the text of what people ask AI to do (emails, tickets, documents, form answers, files) is sent to that company, outside the EU, whenever a feature runs on it.
3. Tick the box that you understand the data leaves the EU, and click **Switch on**.
4. Under **Whose account pays for it?**, choose **WeldSuite's account (uses AI credits)** or **Our own API key**, if the provider offers both.

The workspace owners get an email when someone switches a provider on. If the provider is unavailable, requests fall back to Mistral in the EU.

Switching a provider off sends everything that used it back to the default provider at once.

### Use your own API key

1. Choose **Our own API key**.
2. Paste the key under **API key** and click **Save and check**. WeldSuite stores it encrypted and never shows it again.
3. Use **Test** to check it later, or **Remove key** to delete it.

Calls on your own key are counted in the usage overview but not charged in credits; your provider bills you directly.

---

## Default provider and per-feature choices

- **Default provider**: the provider every feature uses unless you set something else. Pick it from the providers you switched on.
- **Per feature**: let a single feature, for example **WeldMail** or **WeldDesk translation**, use another provider or model. **Default** follows the workspace default.

Some features always run on a provider WeldSuite chooses; they show the provider as set by WeldSuite.

---

## See what AI is used

**Usage** shows the credits and tokens AI used, for **This month** or **Last month**, **By provider** or **By feature**. Calls on your own key show as **Own key, not charged**.

---

## Services outside the EU

Some features need a service that runs outside the EU, for example Google for Gmail, Google Calendar and Google Sheets steps in workflows, Slack, Shopify, or the Git providers WeldMerge connects to. Each one is off until an owner or admin allows it.

Open **Settings** → **Services outside the EU**. The services are in two groups:

- **Run on WeldSuite's account**: WeldSuite holds the account with the service and calls it for your workspace.
- **Integrations you connect**: your workspace connects its own account with the service.

Each service shows **What leaves the EU**, where it goes and which features it is **Used by**. To allow one:

1. Switch on **Allow** for the service.
2. Read the dialog: what is sent, where it goes and when.
3. Tick the box that you understand the data leaves the EU, and click **Switch on**.

Your name and the time are recorded in the [activity log](/settings/activity-log). Switching a service off stops every call to it at once. Its connections stay saved, so switching it on again picks up where it left off.

While a service is off, the features that need it show a notice that they are switched off. In **Settings** → **Integrations**, apps that need such a service are marked **Leaves the EU**.

AI providers outside the EU are not on this page: you allow them under **Settings** → **AI**.

---

## Next steps

- [Where your data is stored](/settings/data-location)
- [Plans, billing and credits](/settings/billing-and-credits)
- [Integrations](/settings/integrations)
- [WeldAgent](/weldagent)
- [Connect an AI assistant (MCP)](/settings/mcp-server)
