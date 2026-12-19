---
title: Analytics
description: See how much mail comes in and goes out, how fast you reply and which conversations still wait for an answer.
---

**Analytics** in the WeldMail sidebar shows how your mailboxes are doing, on one page: how much mail came in and went out, how fast you replied, and which conversations are still waiting for an answer. {% .lead %}

{% figure src="/images/help/weldmail-analytics.png" alt="The WeldMail Analytics page with numbers for received, sent, first reply time and unanswered threads, a chart of mail over time and bars per mailbox" caption="Analytics for the last 30 days, compared with the 30 days before." /%}

---

## Open Analytics

Click **Analytics** in the WeldMail sidebar, under the mailboxes. The page opens on the last 30 days, compared with the 30 days before.

- **Pick a range** with the date button at the top: a preset such as **This month** or **Last quarter**, or a **Custom range**.
- **Compare with previous period** shows how each number changed against the period of the same length just before. Turn it off to see the numbers alone.
- Days follow your workspace's time zone, which the page shows under its title.

The numbers are read when you open the page. **Refresh** reads them again.

---

## What the numbers mean

| Number | What it counts |
| --- | --- |
| **Received** | The mail that arrived in the range. Mail in the inbox, **Promotions**, the archive and **Trash** all counts; **Spam** doesn't. |
| **Sent** | The mail your mailboxes sent in the range. Scheduled mail counts once it has gone out; drafts and mail that failed to send don't. |
| **First reply time** | For each conversation someone else started, how long it took your mailbox to send its first reply: the median, with the average under it. It counts on the day of the reply. Shorter is better. |
| **Unanswered threads** | The conversations in your inbox whose latest message is one you received and haven't answered yet. It shows the state right now and doesn't change with the range. |

**First reply time** and **Unanswered threads** leave **Promotions** out: newsletters and marketing mail don't expect a reply. Archived mail, **Spam** and **Trash** don't count as unanswered either, so archiving a conversation takes it off the list.

Below the numbers, charts show the mail received and sent day by day. Bars show each number per mailbox, and the mail received per hour of the day, so you can see when most of it comes in.

{% callout title="Notifications in the inbox" %}
Automatic mail that lands in the inbox, such as alerts or receipts, never gets a reply and counts as unanswered until you archive it.
{% /callout %}

---

## Whose mail counts

The numbers count the same mailboxes you can open in WeldMail:

- Shared mailboxes, and the mailboxes assigned to you.
- For admins, also the mailboxes no one is assigned to.

Mail in a colleague's private mailbox never counts in your numbers, so two people can see different numbers on the same page. Who can open which mailbox is set in **Settings → Apps → WeldMail**: see [Shared mailboxes and groups](/weldmail/shared-mailboxes).

To open Analytics at all, a role needs the WeldMail **Analytics** permission. Workspace owners, admins, members and viewers have it.

---

## Next steps

- [Organize your mail](/weldmail/organize-mail)
- [Shared mailboxes and groups](/weldmail/shared-mailboxes)
