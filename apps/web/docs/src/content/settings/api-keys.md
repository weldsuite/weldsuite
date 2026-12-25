---
title: API keys
description: Create an API key so your own software can read and change WeldSuite data through the public API.
---

An API key lets your own software use the WeldSuite API. Each key belongs to the workspace and can only do what you allow when you create it. {% .lead %}

Owners and admins can create API keys. API keys aren't included in plans for private use.

---

## Create an API key

1. Open **Settings** → **API Keys** and click **Generate Key**.
2. Enter a name that says what the key is for and, optionally, a description.
3. Tick the permissions the key needs. Give it as few as possible. You need at least one.
4. Click **Create Key**. WeldSuite may ask you to confirm it's you first.
5. Copy the key and store it somewhere safe, for example in [WeldPass](/weldpass). WeldSuite shows it only once.

Permissions that send messages, such as sending email, are never included in **All**. Tick them yourself if the key needs them.

---

## Use the key

The base URL is `https://api.weldsuite.eu`. Send the key with every request, in one of these headers:

```text
Authorization: Bearer wsk_your_api_key
X-Api-Key: wsk_your_api_key
```

The [API reference](https://docs.weldsuite.eu) lists every endpoint.

---

## Delete a key

Open the menu on the key and choose **Delete**. Software that still uses the key loses access. Delete a key straight away if someone else may have seen it.

---

## Next steps

| Guide | Learn how to |
| --- | --- |
| [Webhooks](/settings/webhooks) | Let WeldSuite tell your software when something changes |
| [WeldDesk reports](/welddesk/analytics#bi-connector) | Read helpdesk data in Power BI or Excel |
