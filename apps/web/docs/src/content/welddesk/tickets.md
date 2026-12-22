---
title: Tickets and ticket types
description: Turn conversations into tickets, set their type, priority and fields, and link related tickets together.
---

A ticket is a conversation that needs follow-up. It keeps the whole conversation and adds fields your team uses to sort, route and report on the work. {% .lead %}

---

## Turn a conversation into a ticket

1. Open the conversation in the inbox.
2. Click **Create ticket** in the header.
3. Pick the **Ticket type**.

WeldDesk shows **Ticket created**, and the customer panel opens on the **Ticket** tab. The conversation stays in the inbox, and the customer keeps writing in the same thread.

No ticket types yet? Click **Manage ticket types** in the same menu to create one.

---

## Ticket fields

The **Ticket** tab in the customer panel holds the ticket's fields. On a narrower screen, click **Show details** in the header to open the panel.

| Field | What it is |
| --- | --- |
| **Type** | The ticket type. It decides which extra fields the ticket has. |
| **Priority** | **Urgent**, **High**, **Medium** or **Low**. SLA targets depend on it. |
| **Impact** and **Urgency** | **Low**, **Medium** or **High**. With the priority matrix on, they set the priority. |
| **Team** | The team that handles the ticket. |
| **Tags** | Free labels, up to 20 per ticket. Type to find a tag or create a new one. |
| Custom fields | The fields of the ticket type. Required fields are marked with an asterisk (*). |

Every change is recorded in the conversation as a note for your team, for example "set the priority to High". The customer doesn't see these.

Routing rules can fill in the team, priority and tags for you when a conversation comes in. See [Teams, routing and assignment](/welddesk/routing-and-assignment).

---

## Create ticket types

Ticket types are the kinds of requests you handle, such as "Bug report", "Question" or "Order problem". Each type can have its own fields.

1. Go to **Settings** → **Apps** → **WeldDesk** → **Ticket types**.
2. Click **Create Type**.
3. Enter a **Name** and, under **Details**, a **Ticket Description**.
4. Choose the **Ticket Category**:
   - **Customer**: requests from customers.
   - **Back-office**: internal work, not visible to customers.
   - **Tracker**: internal tickets to coordinate a fix across several customer reports.
5. Under **Attributes**, click **Add attribute** for each field you need. Give it a **Name** and a **Type**: **Text**, **Text (multiline)**, **Number**, **Email**, **Dropdown**, **Multi-select**, **Date** or **Checkbox**. Add **Options** for a dropdown or multi-select, and switch on **Required** if agents must fill it in.
6. Click **Create**.

Every type starts with a **Title** and **Description** attribute. Use the switch next to a type to turn it off: it is then no longer offered when someone creates a ticket. Deleting a type doesn't change tickets that already use it.

---

## Priority matrix

The priority matrix sets a ticket's priority from its impact and urgency, the ITIL way.

1. Go to **Settings** → **Apps** → **WeldDesk** → **Priority matrix**.
2. Switch on **Use the priority matrix**.
3. Check the grid. Each row is an impact, each column an urgency, and each cell the priority that follows. Change a cell to match how your team works, or click **Reset to the ITIL default**.
4. Click **Save**.

The default grid:

| Impact ↓ / Urgency → | **Low** | **Medium** | **High** |
| --- | --- | --- | --- |
| **Low** | Low | Low | Medium |
| **Medium** | Low | Medium | High |
| **High** | Medium | High | Urgent |

When a ticket has both an impact and an urgency, its priority follows the grid whenever either one changes. The ticket shows **Priority follows impact × urgency**. You can still set the priority by hand; that holds until someone changes the impact or urgency again.

---

## Link related tickets

Link tickets that belong together, so you can see and handle them as a group. Open the **Ticket** tab and find **Linked tickets**.

- **Link to a parent**: make this ticket part of a bigger one.
- **Link a ticket**: add another ticket below this one as a child ticket.
- **Unlink**: remove a link. The tickets themselves stay as they are.

Search for a ticket by its number, subject or customer. The section lists the **Parent ticket**, **Child tickets** and **Merged duplicates**.

### Merge a duplicate

When a customer opens the same request twice, merge the duplicate into the ticket you keep.

1. Open the duplicate.
2. Click **Actions** → **Merge into another ticket**.
3. Search for the ticket to keep and click it.
4. Click **Merge** to confirm.

The duplicate is closed and marked as merged. A later message from the customer lands on the ticket you kept. A merge can't be undone. Tickets of different customers can't be merged; link them to a major incident instead.

---

## Handle a major incident

When an outage hits many customers at once, collect their tickets under one major incident and keep them all informed in one go.

1. Open the ticket that describes the outage.
2. Click **Actions** → **Mark as major incident**.
3. Under **Linked tickets**, click **Link a ticket** for each affected customer's ticket. They are listed as **Affected customers**.

From **Actions** you can then:

- **Update all customers**: write a message and click **Send update**. It goes out as a reply on the incident and on each open linked ticket, on each ticket's own channel.
- **Close incident**: closes the incident. Tick **Also close its open linked tickets** to close those at the same time.
- **Remove major incident**: removes the mark and unlinks its tickets. The tickets themselves stay as they are.

---

## Assets

The asset register keeps track of laptops, phones, licences and other equipment, and who has them. Attach an asset to a ticket to see which device a request is about.

1. Go to **Settings** → **Apps** → **WeldDesk** and find **Asset register**.
2. Click **Set up**. You need to be an admin who manages custom objects.
3. Click **Open assets** to add your assets.

On a ticket, click **Attach asset** in the **Assets** section and pick the asset.

Under **Device import** you can import the managed devices of your own Microsoft Intune tenant. Microsoft runs outside the EU, so on WeldSuite EU a workspace owner or admin first switches it on under **Settings** → **Services outside the EU**.

---

## Next steps

- [Teams, routing and assignment](/welddesk/routing-and-assignment)
- [SLA policies](/welddesk/sla-policies)
- [Problems](/welddesk/problems)
- [Service requests and approvals](/welddesk/service-requests)
