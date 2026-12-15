---
title: Campaigns
description: Write a WeldReach sequence, add prospects and mailboxes, set the schedule, launch the campaign and follow the results.
---

A campaign sends a sequence of emails to its prospects: a first email and follow-ups that go out only while the prospect has not replied. {% .lead %}

---

## Create a campaign

1. Open **Campaigns** and click **New campaign**.
2. Enter a **Name**, such as Q4 outreach: logistics companies.
3. Click **Create campaign**.

The campaign opens with five tabs: **Sequence**, **Prospects**, **Mailboxes**, **Schedule & settings** and **Stats**. A new campaign is a draft until you launch it.

The **Campaigns** list shows each campaign's status (Draft, Active, Paused, Completed or Archived) and its prospects, sent emails, replies, interested replies and bounces.

---

## Write the sequence

On **Sequence**, the canvas shows the steps from **Prospect added** down. Click an email to edit it.

1. Write the **First email**: a **Subject** and the **Email** itself. It goes out as soon as the prospect starts, within the sending window.
2. Click **Add follow-up** for each next email, up to 10 steps in total.
3. For each follow-up, set the wait: **Send after** a number of days and hours **without a reply** (0 to 90 days, 0 to 23 hours).
4. Turn on **Reply in the same thread** to send a follow-up as a reply (Re:) to the earlier email, so it appears in the same conversation.
5. Click **Save sequence**.

{% figure src="/images/help/weldreach-campaign-sequence.png" alt="The Sequence tab of a draft campaign: the canvas with Prospect added, the first email, a three-day wait and a follow-up, and the First email panel with subject, email, variables and preview" caption="The sequence of a draft campaign, with the first email open for editing and its preview for a sample prospect." /%}

### Personalise with variables

Click **Insert variable** to add a prospect's details: First name, Last name, Full name, Email address, Company and Job title, the sender's first, last and full name, and your custom fields.

Add a fallback after a bar for prospects where the value is empty. For example, `{{firstName|there}}` writes "there" when the first name is missing. Without a fallback, a prospect with an empty value is skipped, so nobody ever gets an email with braces in it.

The **Preview** shows the email for a real or sample prospect, and warns when some prospects would be skipped. WeldReach adds your opt-out line and sender details below every email when it is sent.

{% callout title="Pause before you edit" %}
Steps cannot change while the campaign is sending. Pause the campaign, make your changes, then resume.
{% /callout %}

---

## Add prospects

1. On **Prospects**, click **Add prospects**.
2. Choose **From a list** and pick one of your prospect lists, or **Pick prospects** and select them one by one.
3. Click **Add to campaign**.

Some prospects are left out, with the reason: already in this campaign, already in another active campaign, opted out, bounced or blocked, a consumer address, or not a valid address.

The tab lists each prospect with their status, sending mailbox, steps sent, next email and, when they stopped, why. A sequence stops for a prospect when they reply, someone at their company replies (if you chose that in settings), the email bounces, they opt out, or a variable in the email is empty.

---

## Choose the mailboxes

On **Mailboxes**, tick the mailboxes that send for this campaign. The campaign rotates over them, and each prospect keeps the mailbox that sent their first email.

Only ready mailboxes send. A mailbox that is still warming up joins in when its warmup is done. A campaign needs at least one ready mailbox to launch. See [Mailboxes and warmup](/weldreach/mailboxes-and-warmup).

---

## Schedule and settings

New campaigns start with the defaults from [WeldReach settings](/weldreach/settings). Change them per campaign on **Schedule & settings**:

| Setting | What it does |
| --- | --- |
| **Campaign name** and **Owner** | The owner is the teammate responsible for the campaign and its replies |
| **Time zone** | The sending window follows this time zone |
| **Send on** | The days emails go out |
| **Window starts** and **Window ends** | The hours emails go out |
| **Emails per day** | The most this campaign sends in a day, across all its mailboxes (1 to 10,000) |
| **Minutes between emails** | The shortest gap between two emails from the same mailbox (1 to 240) |
| **Stop on automatic replies** | When on, out-of-office and other automatic replies also stop the sequence |

Your mailboxes and your workspace limit can lower the numbers, never raise them.

---

## Launch, pause and resume

1. Click **Launch**.
2. Check the number of prospects and steps in **Launch this campaign?** and confirm.

Emails start going out within the sending window, from your ready mailboxes. Click **Pause** to stop sending at any time and **Resume** to carry on.

WeldReach also pauses a campaign by itself, for example when too many emails bounce or no ready mailbox is left. The campaign then shows the reason. Fix it and click **Resume**.

---

## Read the stats

**Stats** shows the campaign's prospects, emails sent, replies, interested replies, bounces and opt-outs, each with its share of the emails sent. **Per step** shows what each email of the sequence sent, drew in and bounced.

The **Overview** page adds up all campaigns: sent today and in the last 7 days, replies, interested replies, reply rate and bounce rate, with a chart of the last 14 days.

---

## Next steps

- [Inbox and replies](/weldreach/inbox)
- [Prospects](/weldreach/prospects)
- [Mailboxes and warmup](/weldreach/mailboxes-and-warmup)
