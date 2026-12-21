---
title: Teams, routing and assignment
description: Group agents into teams, route new conversations to the right team, hand them out automatically and escalate when they wait too long.
---

Set up who handles what once, and WeldDesk sends each new conversation to the right team and the right agent. {% .lead %}

All of these settings are in **Settings** → **Apps** → **WeldDesk**, under **Tickets & routing**. You need permission to manage settings to change them.

---

## How it fits together

When a customer writes in, WeldDesk:

1. Runs your **routing rules** in order. The first rule that matches can move the conversation to a team, set its priority, add tags or assign it.
2. Hands the conversation to an agent with **assignment**, if nobody owns it yet. When the conversation has a team, the agent is picked from that team's members.
3. Watches the team's **escalation rules** while the conversation stays open.

---

## Create a team

1. Go to **Settings** → **Apps** → **WeldDesk** → **Teams**.
2. Click **New team**.
3. Fill in the team:

   | Field | What it does |
   | --- | --- |
   | **Name** and **Description** | How the team shows up in the inbox, filters and reports. |
   | **Members** | The teammates who take the team's conversations. A team without members leaves its conversations to the general assignment list. |
   | **Manager** | The person escalation rules can hand a conversation to. |
   | **Active** | Inactive teams aren't offered for routing, and escalation skips them. |
   | **Order** | The order used when a conversation escalates to the next team. |

4. Click **Save team**.

Deleting a team doesn't move its conversations. They keep the team until someone changes it.

---

## Escalate conversations that wait too long

Each team can have escalation rules. WeldDesk checks them every minute for the team's open conversations.

1. Open the team in **Teams**.
2. Under **Escalation rules**, click **Add rule**.
3. Choose **When**:
   - **Nobody has picked it up**
   - **The customer is waiting for a reply**
   - **An SLA target is breached**
4. Enter **After** how many **minutes** the rule fires.
5. Choose **Escalate to**: **The team's manager**, **The next team** or **A teammate**.
6. Switch on **Let the customer know** to send the customer a short message that their request was escalated.
7. Click **Save team**.

A rule fires once, and again only after the situation starts over, for example when the conversation is reopened. The escalation is recorded in the conversation, with the reason.

---

## Route new conversations

Routing rules look at each new conversation and decide where it goes.

1. Go to **Settings** → **Apps** → **WeldDesk** → **Routing**.
2. Click **New rule** and give it a **Name**.
3. Under **When a conversation matches**, pick the **Channels**, **Ticket types**, **Tags**, **Priorities** or **Teams** it applies to. Leave a field empty to match anything. A conversation matches the tags when it has any of them.
4. Under **Then**, choose what the rule does: **Move to team**, **Assign to**, **Set priority** or **Add tags**. Leave the others on **Don't change**.
5. Make sure **Enabled** is on and click **Save rule**.

How rules run:

- They are checked in the order of the list when a conversation starts, on any channel, and again when its type or tags change. Use the arrows to change the order.
- The first enabled rule whose conditions all match is applied. The rest are skipped.
- A team someone set by hand is never overridden.
- **Assign to** only applies when nobody owns the conversation yet. A rule never takes a conversation away from its owner.

---

## Hand out conversations automatically

Assignment decides who gets a new conversation that has no owner.

1. Go to **Settings** → **Apps** → **WeldDesk** → **Assignment**.
2. Under **How new conversations are handed out**, choose:
   - **Off**: new conversations wait in **Unassigned** until someone picks them up.
   - **Round robin**: teammates take turns, one conversation each.
   - **Balanced**: the teammate with the fewest open conversations gets the next one.
3. Under **Who takes new conversations**, tick the teammates who take part. Pick at least one, or new conversations stay unassigned.
4. Optional: switch on **Limit open conversations** and enter how many **open conversations per teammate** someone can have before they are skipped.
5. Click **Save**.

When a conversation has a team with members, WeldDesk picks among that team's members instead.

---

## Go away for a while

When assignment is on and you are in the rotation, the inbox shows your status above the conversation list: **Available** or **Away**. Click it and choose the other one. The same menu has **Take calls** when your workspace has a phone number.

While you are away, new conversations go to your teammates. Conversations you already own stay with you. You can also switch **Available for new conversations** on the **Assignment** settings page.

---

## Next steps

- [SLA policies](/welddesk/sla-policies)
- [Tickets and ticket types](/welddesk/tickets)
- [Handle conversations](/welddesk/handle-tickets)
