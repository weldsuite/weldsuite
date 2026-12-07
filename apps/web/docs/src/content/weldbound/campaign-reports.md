---
title: Campaign reports
description: What the numbers in a WeldBound campaign report mean, from recipients and deliveries to opens, clicks, unsubscribes, complaints and bounces, and why opens are an estimate.
screenshots_todo:
  - file: weldbound-report.png
    shows: A campaign report with the number tiles, Opens and clicks per hour, Links and Receiving domains
---

Every campaign that has started sending has a report. Open it with **View report** on **Campaigns**. While the campaign is going out, the report refreshes by itself. {% .lead %}

---

## The numbers

| Number | What it counts |
| --- | --- |
| **Recipients** | The people the campaign was sent to. **Skipped** are people left out at the last moment, for example because they unsubscribed after the campaign started. |
| **Delivered** | Emails the receiving mail server accepted. The rate is a share of the emails WeldBound tried to send: the recipients without the skipped ones. |
| **Opened** | People who opened the email at least once. The rate is a share of the delivered emails. This number is an estimate, see below. |
| **Clicked** | People who clicked at least one link, as a share of the delivered emails. Clicks by security scanners are left out. |
| **Unsubscribed** | People who unsubscribed through this email. |
| **Complaints** | People who marked the email as spam. They are unsubscribed from every topic. |
| **Bounced** | Emails that bounced for good, because the address does not exist or no longer accepts email. The rate is a share of the emails WeldBound tried to send. **Soft bounces**, temporary problems such as a full mailbox, are shown apart. |
| **Failed** | Emails that could not be handed over to the sending servers. The tile also shows the **Automated clicks not counted**. |

Opens and clicks count people, not events: someone who opens your email three times counts once. The **Last 30 days** on the **Overview** add up the same numbers for all your campaigns.

---

## Opens are an estimate

An open is counted when the email's images load. That makes the number imprecise in both directions:

- Apple Mail's privacy protection, and some other mail services, load the images of every email, read or not. Those opens are counted, because they are the only signal there is, so open rates can look higher than they are.
- People whose email app blocks images are not counted, even when they read the email.

Use opens to compare your own campaigns with each other. Clicks show better what people actually did.

---

## Automated clicks

Company mail filters and security scanners open every link in an email to check it, usually seconds after it arrives. WeldBound does not count clicks that come within 2 seconds of delivery or from known scanners. They are shown as **Automated clicks not counted**, and do not change any other number.

---

## The rest of the report

- **Opens and clicks per hour**: when people read and clicked.
- **Links**: every link in the email, with its **Clicks** (all clicks) and **People** (how many different people clicked it).
- **Receiving domains**: delivered, bounced, opened and clicked per domain, such as `gmail.com` or `outlook.com`. A domain with many bounces or no opens may be filtering your email.
- **Recipients**: every recipient with their status, when the email was delivered, and their opens and clicks. Search by email address, or filter by status.

| Recipient status | What it means |
| --- | --- |
| **Queued** | Waiting to be sent. |
| **Sending** | Being handed over to the sending servers. |
| **Sent** | Handed over; waiting for the receiving server. |
| **Delivered** | The receiving server accepted it. |
| **Delayed** | The receiving server asked to try again later. The sending servers keep trying. |
| **Bounced** | The receiving server refused it. |
| **Failed** | It could not be handed over. |
| **Skipped** | Left out at the last moment, for example after an unsubscribe. |
| **Unknown** | Sending was interrupted, and it is not certain the email left. WeldBound never sends it a second time. |

---

## What to watch

- **Bounces** above 2% mean part of your list is out of date or was never right. Check where those addresses came from.
- **Complaints** above 0.1% mean people do not recognise you or did not expect the email. Use a sender name people know, and send what they signed up for.
- High bounces or complaints pause a campaign and can lower your sending level, see [Sending limits](/weldbound/get-started#sending-limits).

---

## Next steps

- [Send a campaign](/weldbound/campaigns)
- [Contacts and consent](/weldbound/contacts-and-consent)
