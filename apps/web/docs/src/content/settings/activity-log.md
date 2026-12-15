---
title: Activity log
description: See who changed what in your workspace, and send the audit log to your own log system as it happens.
---

The **Activity Log** records the changes made in your workspace: who created, changed or deleted which record, and when. {% .lead %}

Changes made through integrations, workflows and AI assistants are recorded too, the same way as changes made in the browser.

---

## Find a change

1. Open **Settings** → **Activity Log**.
2. Narrow the list with the filters:
   - **Entity Type**, for example **Company**, **Task** or **Invoice**.
   - **Action**, for example created, updated or deleted.
   - **User**: the member who made the change.
   - A **Start date** and **End date**.
3. Or type in **Search activity...** to search the descriptions.

Each row shows the **Time**, the **Record**, the **Action**, the **User** and a **Description**. Expand a row to see the **Changes**: the fields that changed, with their old and new values.

Many records also show their own history in their detail panel, so you can see what happened to one company or ticket without opening Settings.

---

## Log streaming

Log streaming sends every new entry of the activity log to your own log system, such as a SIEM, as it happens. Owners and admins set it up at the bottom of the **Activity Log** page, under **Log streaming**.

### Add a stream

1. Click **Add stream**.
2. Enter a **Name**, for example "Production Splunk".
3. Choose the **Type**:
   - **Splunk HTTP Event Collector**: enter the HEC **URL** and **Token**. Under **Splunk settings** you can set the **Index**, **Source**, **Sourcetype** and **Host**, or leave them empty to use the defaults.
   - **HTTP collector**: any HTTPS endpoint that accepts a POST. Enter the **URL** and, if the collector needs one, a **Token**. Under **HTTP settings**, choose the **Auth header name** and the **Body format**: one JSON document, or one event per line (NDJSON).
4. Click **Add stream**.

The URL must use HTTPS and can't point to a private or local address. A saved token is never shown again.

### How delivery works

- A new stream starts with events from now on. Earlier history is not sent.
- Events arrive in order and at least once, so your collector should accept an event it has seen before.
- After a failure, the stream retries with a growing delay. After many failures in a row it is **Switched off**; **Switch back on** continues where it stopped.
- **Pause** and **Resume** stop and restart a stream without losing events.

Use **Send test event** to check a stream. A workspace can have up to 5 streams.

---

## Next steps

- [Webhooks](/settings/webhooks)
- [Team and permissions](/settings/team-and-permissions)
- [Settings overview](/settings)
