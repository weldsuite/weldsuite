---
title: Service requests and approvals
description: Set up a service catalogue with approval steps and fulfilment tasks, and handle requests such as a new laptop or system access.
---

Some requests are not problems but orders: a new laptop, access to a system, a new colleague's accounts. The service catalogue lists them, each with the approvals it needs and the tasks that deliver it. {% .lead %}

---

## How a service request works

1. A ticket becomes a service request for a catalogue item.
2. The item's approval steps are decided one by one. Without steps, the request goes straight to fulfilment.
3. Once every step is approved, WeldDesk creates the item's fulfilment tasks in WeldFlow, linked to the request.
4. Your team delivers, closes the tasks and closes the ticket.

Each step is recorded in the conversation, so everyone can see where the request stands.

---

## Set up the catalogue

1. Go to **Settings** → **Apps** → **WeldDesk** → **Service catalogue**.
2. Click **New item**.
3. Under **The item**, enter a **Name**, a one-line **Summary**, a **Description**, a **Category**, an **Icon** and a **Delivery estimate** such as "2 working days".
4. Under **Form and routing**, pick the **Form (ticket type)**: a customer ticket type whose fields hold the details of the request. Optionally set the **Team** and **Priority** the request gets.
5. Under **Who can see it**, leave the list empty for everyone, or pick the companies whose people may request the item.
6. Under **Approval steps**, click **Add step** for each approval, in order. Give the step a name and choose the **Approver**:
   - **A member**: one teammate.
   - **Manager of a team**: the manager of the team you pick.
   - **The team of the request**: the manager of the team the request belongs to.
7. Under **Fulfilment tasks**, click **Add task** for each task. Enter a **Title**, a **Description**, the **Assignee** (or **The owner of the request**) and **Due after (days)**.
8. Leave **Show in the help center** on to make the item available, and click **Save**.

Use the arrows in the list to change the order of the items. To retire an item, switch it off instead of deleting it while requests for it still wait for approval.

{% callout title="Help center site" %}
Catalogue items are meant to be requested by signed-in readers of your help center. WeldSuite EU doesn't host the help center site yet, so for now your agents start service requests from tickets, as described below.
{% /callout %}

---

## Start a service request from a ticket

1. Open the ticket in the inbox and go to the **Ticket** tab in the customer panel.
2. Under **Service request**, click **Make this a service request**.
3. Pick the catalogue item and click **Start request**.

The item sets the ticket's type, team and priority and starts its approval steps. A closed or merged ticket can't become a service request.

---

## Approve or reject a request

Open **WeldDesk** and click **Approvals** in the sidebar. The list shows the service requests waiting for a decision: who requested them, the ticket number, the step and how long they have been waiting. The ones waiting for you are in bold.

1. If you manage settings, choose **Everyone** instead of **Mine** at the top of the list to see every waiting request. **Filter** narrows the list to one catalogue item.
2. Click a request. Its approval steps open beside the list: who decides each step, where it stands and any comment.
3. Click **Approve** or **Reject**, add an optional note, then click **Approve** or **Reject** below the note to send it (or press **Ctrl+Enter**, **Cmd+Enter** on a Mac).

To read the whole ticket, click **Open request** below the steps.

Only the approver of a step can decide it. A step without an approver is decided by someone who manages the catalogue. A rejected step stops the request.

If the fulfilment tasks weren't created after the approval, open the ticket and click **Create the tasks** under **Service request**.

---

## Next steps

- [Tickets and ticket types](/welddesk/tickets)
- [Teams, routing and assignment](/welddesk/routing-and-assignment)
- [WeldFlow](/weldflow)
