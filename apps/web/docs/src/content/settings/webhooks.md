---
title: Webhooks
description: Send WeldSuite events, such as a new company or an updated contact, to your own systems as they happen.
---

A webhook tells another system when something changes in WeldSuite. Each time a subscribed event happens, WeldSuite sends a signed message to the address you choose. {% .lead %}

Use webhooks when your own software, or a service you use, needs to react to WeldSuite. To automate steps inside WeldSuite, use [WeldConnect](/weldconnect) workflows instead.

Owners and admins can create and change webhooks.

---

## Create a webhook

1. Open **Settings** → **Webhooks** and click **Create Webhook**.
2. Fill in:
   - **Name** and, optionally, a **Description** of what the webhook is for.
   - **Endpoint URL**: the https:// address that receives the messages. It must be reachable from the internet; local and private network addresses are refused.
   - **Events**: the events to send, for example `company.created` or `person.updated`. Select at least one.
   - **Custom Headers (optional)**: extra headers your endpoint expects, such as an access token. Click **Add Header** for each one.
3. Click **Create Webhook**.
4. The **Webhook Secret** dialog shows the secret once. Copy it and store it safely, then click **I've saved my secret**.

---

## What your endpoint receives

For every event, WeldSuite sends a `POST` request with a JSON body:

```json
{
  "id": "the event's id",
  "type": "company.created",
  "workspaceId": "your workspace's id",
  "timestamp": "when it happened",
  "data": { "...": "the record as it is now" }
}
```

The request has these headers, followed by your custom headers:

| Header | Contains |
| --- | --- |
| `X-WeldSuite-Event` | The event type, for example `company.created`. |
| `X-WeldSuite-Signature` | An HMAC SHA-256 of the request body, made with your webhook secret, as a hex string. |

To check that a message really comes from WeldSuite, compute the HMAC SHA-256 of the raw body with your secret and compare it with `X-WeldSuite-Signature`. Ignore messages that don't match.

Your endpoint should answer with a 2xx status within 10 seconds. The same event is never delivered twice to one webhook; use the `id` to spot a retry you already handled.

---

## Deliveries and retries

- If your endpoint can't be reached or answers with a 5xx error, WeldSuite tries again right away.
- If that fails too, it retries later with growing intervals, up to five attempts in all.
- After 20 failed deliveries in a row, the webhook is **Disabled**. Fix your endpoint, then **Resume** it.

Choose **View Deliveries** on a webhook to see the **Recent Deliveries**, with their **Status** (**Delivered**, **Pending**, **Retrying** or failed), the **Response** code, the **Duration** and the **Attempt** number.

---

## Manage a webhook

Open the menu on a webhook's row:

| Action | What it does |
| --- | --- |
| **Edit** | Change the name, address, events or headers. |
| **Send Test Event** | Send a test message to check your endpoint. |
| **Rotate Secret** | Create a new secret. The old one stops working, so update your endpoint. |
| **Pause** / **Resume** | Stop and restart deliveries without deleting the webhook. |
| **View Deliveries** | See recent deliveries and their results. |
| **Delete** | Stop all deliveries for good. This can't be undone. |

---

## Next steps

- [Activity log](/settings/activity-log)
- [Integrations](/settings/integrations)
- [WeldConnect](/weldconnect)
