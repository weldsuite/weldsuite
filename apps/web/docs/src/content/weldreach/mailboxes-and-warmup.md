---
title: Mailboxes and warmup
description: Connect the mailboxes WeldReach sends from, and see the build-up and limits that protect your sending reputation.
---

Campaigns send from mailboxes you connect yourself, at the provider where you already have them. **Mailboxes & domains** shows each mailbox, its status and what it sends. {% .lead %}

---

## Connect a mailbox

You need a mailbox on your own domain, with a login for sending (SMTP) and for reading (IMAP). Personal addresses, such as gmail.com or outlook.com, can't be used. Connecting a mailbox costs nothing extra.

1. Open **Mailboxes & domains** and click **Connect mailbox**.
2. Fill in the **Email address** and the **First name** and **Last name** of the sender.
3. Fill in the **Outgoing mail server (SMTP)**, its port (587 or 465), and the **Incoming mail server (IMAP)**. Your provider lists these in its help pages.
4. Fill in the **Password**, and the **Username** if it is not the email address.
5. Click **Check and save**.

WeldReach signs in to both servers first. If one refuses, you see which one and what it answered, and nothing is saved. The login is stored encrypted.

- **Google Workspace**: click **Fill in Google Workspace** for the servers, and use an app password instead of your normal password. Google is outside the EU, so an owner or admin first switches it on under [Services outside the EU](/settings/ai).
- **Microsoft 365**: it no longer accepts passwords for this, so its mailboxes can't be connected yet.

WeldReach checks each mailbox for replies every five minutes, in the inbox and the spam folder. It stores only mail that belongs to your campaigns, and leaves your mail marked as read or unread as it was.

### Enter a new login

When you change a mailbox's password, click **Enter a new login** next to it. When the mail server refuses the old login twice, the mailbox shows **Error** and stops sending until you do.

---

## Domains

The **Domains** table lists the domains of your mailboxes.

| Column | What it shows |
| --- | --- |
| **Domain** | The outreach domain |
| **Status** | Connecting, Connected, Error or Disconnecting |
| **DNS checks** | Whether **SPF**, **DKIM**, **DMARC** and **MX** are in place, when they were checked |
| **Mailboxes** | How many mailboxes are on the domain |

**Disconnect** stops WeldReach from using a domain. Delete the domain's mailboxes first. The domain itself is not changed.

---

## Mailboxes

The **Mailboxes** table shows every outreach mailbox.

| Column | What it shows |
| --- | --- |
| **Mailbox** | The address it sends from |
| **Type** | **Connected mailbox**; older mailboxes show **Google inbox** or **Shared inbox** |
| **Status** | Setting up, Warming up, Ready, Paused, Suspended or Error, with the reason when it is paused |
| **Warmup** | A dash for a connected mailbox, which takes no part in the warmup network |
| **Sent today** | Emails sent today, out of what the mailbox may send today |
| **Last sent** | When it last sent an email |

**Delete** makes WeldReach stop using a mailbox and forget its login. The mailbox itself stays at your provider. Campaigns that use it carry on with their other mailboxes.

---

## Building up

A connected mailbox can send right away, at a low volume: 10 emails on the first day, and 5 more each day up to its daily limit. This gives mail providers time to get used to it.

If your mailbox or domain is brand new, use it for normal email for a few weeks before you start a campaign.

---

## Sending limits

WeldReach keeps volumes low so your domains stay healthy:

- **Daily limit per mailbox**: 30 emails by default, at most 50. Set it in [WeldReach settings](/weldreach/settings).
- **Ramp-up**: a new mailbox starts with 10 emails a day and builds up to its daily limit step by step.
- **Gap between emails**: at least a few minutes between two emails from the same mailbox, with a little random time added. Each campaign sets its own gap.
- **Campaign limit**: each campaign has its own maximum per day, across all its mailboxes. Mailbox limits can lower it, never raise it.

---

## Automatic pauses

WeldReach pauses sending by itself when something looks wrong:

- A **mailbox** is paused after too many hard bounces in one day, or when it reports problems.
- A **campaign** is paused when more than 3% of its recent emails bounce, or when it has no ready mailbox left.

The campaign shows **This campaign was paused automatically** with the reason. Fix the cause, then click **Resume**.

---

## Mailbox health on the overview

**Overview** in the sidebar shows **Mailbox health**: how many mailboxes are ready to send, paused or need attention. Click **Manage mailboxes** to open **Mailboxes & domains**.

---

## Next steps

- [Campaigns](/weldreach/campaigns)
- [WeldReach settings](/weldreach/settings)
- [WeldReach overview](/weldreach)
