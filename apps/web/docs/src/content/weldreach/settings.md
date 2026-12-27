---
title: WeldReach settings
description: Set your sender details, the sending defaults for new campaigns and the suppression list.
---

WeldReach's settings are in **Settings → Apps → WeldReach**. You need permission to change WeldReach settings to edit them. {% .lead %}

---

## Sender identity

These details are shown in the footer of every email, together with the opt-out line.

- **Company name**
- **Company address**: a postal address, required by anti-spam law in many countries.
- **Opt-out line**: added to every email. Replying "stop" adds the person to your suppression list.

---

## Sending defaults

New campaigns start with these values. You can change them for each campaign on its **Schedule & settings** tab.

| Setting | What it does |
| --- | --- |
| **Time zone** | The time zone of the sending window |
| **Send on** | The days of the week emails go out |
| **From** and **Until** | The hours emails go out |
| **Daily limit per mailbox** | At most 50. Mailboxes ramp up to this number gradually. |
| **When someone replies, stop emailing** | **Only that person**, or **Everyone at their company** |

Click **Save settings** to keep your changes to the sender identity and sending defaults.

---

## Suppression list

Email addresses and domains on the suppression list are never contacted. Unsubscribes and bounces are added automatically.

To add addresses yourself:

1. Click **Add to list**.
2. Enter one email address or domain per line, for example `name@company.com` or `company.com`. A domain blocks every address at that domain.
3. Click **Add**.

Search the list for an address or domain. The table shows each entry's type, reason (Unsubscribed, Bounced, Complained, Added by hand or Negative reply), source and date. **Remove from list** makes an address or domain reachable again.

---

## Next steps

- [Campaigns](/weldreach/campaigns)
- [Mailboxes and warmup](/weldreach/mailboxes-and-warmup)
- [WeldReach overview](/weldreach)
