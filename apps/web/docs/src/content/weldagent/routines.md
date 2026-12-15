---
title: Routines and events
description: Let a workspace agent work on a schedule or when something happens in the workspace, test it, and follow its runs.
---

An agent doesn't have to wait until someone chats with it. Routines run it on a schedule, such as every weekday at 08:00, and event triggers start it when something happens, such as a new ticket. {% .lead %}

---

## Before routines run

Routines and event triggers only run while the agent is **Active**. A new agent goes live when its setup is saved. Click **Pause** at the top of the agent's page to stop them for a while, and **Activate** to start them again. You can still chat with a paused agent.

Every run uses AI and is charged to your workspace's AI credits, so a routine that runs every hour costs more than one that runs once a day.

---

## Add a routine

The quickest way is to ask the agent in your chat, for example "every Monday at 9, send me the deals that haven't moved in two weeks". It sets up the routine and confirms it in the chat.

To add one yourself:

1. Open the agent's settings and go to **Routines**. Once the agent has routines, the button at the top of its page that counts them (for example **2 scheduled**) opens this tab too.
2. Click **Add routine**.
3. Give it a **Routine name** and write what the agent should do each time it runs.
4. Pick a schedule:

   | Schedule | Runs |
   | --- | --- |
   | **Every hour** | Once an hour |
   | **Every day at 08:00** | Every morning |
   | **Weekdays at 08:00** | Monday to Friday |
   | **Mondays at 08:00** | Once a week |
   | **Custom (cron)** | On your own schedule, see below |

5. Leave **Ask for approval before actions that change data or run code** on to approve changes before they happen. Turn it off only for a routine you trust to make changes on its own.
6. Click **Create routine**.

Times follow your computer's time zone, which the routine card shows next to the schedule.

{% callout title="Routines run on the hour" %}
Routines are checked once an hour, so a routine runs at the first check after its scheduled time. A routine set for 08:15 runs around 09:00.
{% /callout %}

### A custom schedule

A custom schedule is a cron expression of five parts: minute, hour, day of the month, month and day of the week. A `*` means "any". Some examples:

| Expression | Runs |
| --- | --- |
| `0 9 * * 1-5` | 09:00, Monday to Friday |
| `0 7 * * 1` | 07:00 every Monday |
| `0 17 1 * *` | 17:00 on the first of each month |

---

## Where the results go

Each run posts its result in the chat of the person who created the routine, with a notification. In the chat, those messages say **From routine** followed by the routine's name.

When a routine wants to make a change that needs approval, the agent's owner gets the request and approves or rejects it.

---

## Manage routines

Each routine shows as a card under **Scheduled routines**, with its schedule and the time of its next run. A routine that asks for approval has the badge **Asks first**.

- The switch on the card pauses the routine or turns it back on.
- **Test** runs it once right now. The result appears under **Activity**.
- **Delete** removes the routine.

---

## Event triggers

Event triggers start the agent when something happens in the workspace, for example **When a ticket is created** or **When a deal is won**. They come from the agent's instructions: describe the event in the setup chat or in the **Instructions** on the **General** tab, such as "when a new ticket arrives, triage it".

The triggers show under **Event triggers** on the **Routines** tab. Events the agent can react to include contacts, companies, tickets, tasks, leads, deals, emails, invoices, orders and helpdesk conversations being created, updated, completed, won, paid and more.

An event trigger runs the agent with the access granted to the agent itself. Changes that need approval go to the agent's owner.

---

## Follow the runs

The **Activity** tab lists **Recent runs**: runs from routines, events, WeldChat and **Run now**. Replies in your own chat with the agent are not listed there.

Each run shows what started it (**Manual**, **Routine**, **Routine test**, **Event** or **WeldChat**) and its status:

| Status | Meaning |
| --- | --- |
| **Queued** | Waiting to start |
| **Running** | At work |
| **Completed** | Finished |
| **Failed** | Stopped with an error |

**Run now** starts the agent once on its instructions, outside its schedule.

---

## Next steps

- [Chat with WeldAgent](/weldagent/chat-with-weldagent)
- [Access and team](/weldagent/access-and-team)
- [WeldAgent overview](/weldagent)
