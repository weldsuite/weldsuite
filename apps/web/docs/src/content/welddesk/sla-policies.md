---
title: SLA policies
description: Set how fast your team should reply to and resolve conversations, and see in the inbox when a target is close or missed.
screenshots_todo:
  - file: welddesk-business-hours.png
    shows: Settings → Apps → WeldDesk → Business hours with the timezone, weekday rows from Monday to Sunday, and one holiday
---

An SLA policy sets deadlines for your team: how soon the first reply goes out, how soon each later reply follows, and how soon the request is solved. WeldDesk counts the time and warns you before a deadline runs out. {% .lead %}

---

## What is measured

Each policy can set three targets, per priority:

| Target | Counts from | Until |
| --- | --- | --- |
| **First response** | The customer's first message | The team's first reply |
| **Next response** | Each later customer message | The team's next reply |
| **Resolution** | The first message | The conversation is closed |

The resolution clock pauses while your team waits for the customer. A conversation without a priority is measured against the **Medium** targets.

---

## Create a policy

1. Go to **Settings** → **Apps** → **WeldDesk** → **SLA policies**.
2. Click **New policy**.
3. Under **General**, enter a **Name** and, if you like, a **Description**.
4. Under **Applies to**, click **Add condition** to say which conversations the policy covers. Leave it empty to cover every conversation. See the conditions below.
5. Under **Targets**, enter the hours and minutes for each priority and target. Leave a field empty for no target.
6. Under **Warning before breach**, enter how long before a deadline the team gets a warning. Leave it empty to warn when the last quarter of the time starts.
7. Under **Operational hours**, choose which hours count. See below.
8. Click **Save**.

### Conditions

A policy applies when all of its conditions hold.

| Field | Conditions |
| --- | --- |
| **Priority** | **is**, **is not**, **is higher than**, **is lower than** |
| **Channel**, **Ticket type**, **Team**, **Assignee** | **is**, **is not** |
| **Tags** | **has the tag**, **does not have the tag** |
| **Customer email** | **is**, **is not**, **contains** (for example your customer's domain) |

---

## Which policy applies

You can have several policies, for example one for premium customers and one for everyone else.

- Policies are checked in the **Order** you give them, lowest number first. The first active policy that matches is used.
- Switch on **Default policy** for the one that covers everything else. It has no conditions and is used when no other policy matches. Keep only one default.
- Switch off **Active** to stop using a policy without deleting it.

A change to a policy applies to a conversation the next time that conversation changes, for example with a new message or a new priority. Until then it keeps its current deadlines.

---

## Operational hours

Choose which hours count towards the targets:

- **24/7**: every hour counts, including nights, weekends and holidays.
- **Helpdesk business hours**: only the business hours you set for the whole helpdesk count. This is the default for a new policy. See [Business hours](#business-hours) below.
- **Custom hours**: only the opening hours of this policy count. Pick the **Timezone**, set **Opens** and **Closes** per day or mark a day **Closed**, and add **Holidays** when the team is closed. Tick **Every year** for a holiday on the same date each year.

With business hours or custom hours and a team that is closed at the weekend, a message that arrives on Friday evening starts counting on Monday morning.

---

## Business hours

A policy set to **Helpdesk business hours** counts the hours you set once for the helpdesk, so you don't repeat them in every policy.

1. Go to **Settings** → **Apps** → **WeldDesk** → **Business hours**.
2. Choose the **Timezone**.
3. For each day, switch it on and set **Opens** and **Closes**, or leave it off to mark the day **Closed**. Open at least one day.
4. Under **Holidays**, click **Add holiday** for each day the team is closed. Enter the **Date** and a **Name**, and tick **Every year** for a holiday on the same date each year.
5. Click **Save**.

The clock does not run outside these hours or on a holiday. The deadlines, the warnings before a breach, the breaches and the reports all follow them.

{% callout title="Until you save business hours, the policy counts around the clock" %}
A policy set to **Helpdesk business hours** counts every hour, nights and weekends included, until business hours are saved. The policy editor tells you when none are set, and links to the page.
{% /callout %}

A change applies to a conversation the next time it changes, like a change to a policy.

---

## SLA in the inbox

Each conversation with a target shows an SLA badge in the list and in the header:

| Badge | Meaning |
| --- | --- |
| **First response in 2h** | The next target and the time left. |
| **First response overdue 15m** | The target has passed. |
| **SLA breached** | A target was missed. |
| **SLA paused** | The team is waiting on the customer, so the clock is paused. |
| **SLA met** | The conversation met its targets. |

When a target is about to run out, and when it is missed, WeldDesk notes it in the conversation. To work on the most urgent conversations first, open **Filter** in the inbox and set **Sort** to **Next SLA target**.

An escalation rule can act when a target is missed, for example by handing the conversation to the team's manager. See [Teams, routing and assignment](/welddesk/routing-and-assignment).

---

## Next steps

- [Reports](/welddesk/analytics): see the share of SLA targets met
- [Teams, routing and assignment](/welddesk/routing-and-assignment)
- [Tickets and ticket types](/welddesk/tickets)
