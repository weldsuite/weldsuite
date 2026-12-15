---
title: Mailboxes and warmup
description: See the outreach domains and mailboxes WeldReach sends from, how warmup works, and the limits that protect your sending reputation.
---

Campaigns send from dedicated outreach mailboxes on outreach domains. **Mailboxes & domains** shows each domain's DNS checks and each mailbox's warmup and sending. {% .lead %}

{% callout title="No new mailboxes for now" type="warning" %}
No mailbox provider is available at the moment, so WeldReach cannot create mailboxes or connect domains. The page shows the domains and mailboxes your workspace already has. You can delete a mailbox, and disconnect a domain once it has no mailboxes.
{% /callout %}

---

## Domains

The **Domains** table lists the WeldHost domains connected to WeldReach.

| Column | What it shows |
| --- | --- |
| **Domain** | The outreach domain |
| **Status** | Connecting, Connected, Error or Disconnecting |
| **DNS checks** | Whether **SPF**, **DKIM**, **DMARC** and **MX** are in place, and when they were last checked |
| **Mailboxes** | How many mailboxes live on the domain |

**Disconnect** stops WeldReach from using a domain. Delete the domain's mailboxes first. The domain and its DNS records stay in [WeldHost](/weldhost).

---

## Mailboxes

The **Mailboxes** table shows every outreach mailbox.

| Column | What it shows |
| --- | --- |
| **Mailbox** | The address it sends from |
| **Type** | **Google inbox** or **Shared inbox** |
| **Status** | Setting up, Warming up, Ready, Paused, Suspended or Error, with the reason when it is paused |
| **Warmup** | How far warmup is, for example Day 6 of 14, and the inbox placement |
| **Sent today** | Emails sent today, out of what the mailbox may send today |
| **Last sent** | When it last sent an email |

**Delete** removes a mailbox for good and stops its charge. Campaigns that use it carry on with their other mailboxes.

---

## Warmup

A new mailbox has no sending reputation, so it warms up before it sends campaigns. During warmup it takes part in the WeldSuite warmup network: it exchanges automatically generated emails with other WeldReach mailboxes, and emails that land in spam are moved back to the inbox.

A mailbox joins campaigns when both are true:

- It has warmed up for at least 14 days.
- At least 85% of its warmup emails reached the inbox over the last 3 days (its inbox placement).

The **Warmup** column says what a mailbox is waiting for:

| Message | What it means |
| --- | --- |
| Waiting for more mailboxes | Warmup starts once your mailboxes span at least 3 domains. |
| Warmup takes at least 14 days | The mailbox is still in its warmup period. |
| Not enough warmup emails yet | There is too little data to measure inbox placement. |
| Inbox placement is below 85% | The mailbox joins campaigns once it recovers. |
| We couldn't sign in to this mailbox | Warmup is on hold until the sign-in works again. |

After warmup, a mailbox keeps warming in the background (**Keeping warm**) while it sends.

---

## Sending limits

WeldReach keeps volumes low so your domains stay healthy:

- **Daily limit per mailbox**: 30 emails by default, at most 50. Set it in [WeldReach settings](/weldreach/settings).
- **Ramp-up**: a mailbox that has just finished warmup starts with a few emails a day and builds up to its daily limit step by step.
- **Gap between emails**: at least a few minutes between two emails from the same mailbox, with a little random time added. Each campaign sets its own gap.
- **Campaign limit**: each campaign has its own maximum per day, across all its mailboxes. Mailbox limits can lower it, never raise it.

---

## Automatic pauses

WeldReach pauses sending by itself when something looks wrong:

- A **mailbox** is paused after too many hard bounces in one day, or when it reports problems.
- A **campaign** is paused when more than 3% of its recent emails bounce, when it has no ready mailbox left, or when a mailbox's domain expired.

The campaign shows **This campaign was paused automatically** with the reason. Fix the cause, then click **Resume**.

---

## Mailbox health on the overview

**Overview** in the sidebar shows **Mailbox health**: how many mailboxes are ready to send, warming up, paused or need attention, and the average inbox placement. Click **Manage mailboxes** to open **Mailboxes & domains**.

---

## Next steps

- [Campaigns](/weldreach/campaigns)
- [WeldReach settings](/weldreach/settings)
- [WeldReach overview](/weldreach)
