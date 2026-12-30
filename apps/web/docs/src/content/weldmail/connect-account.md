---
title: Add an email address
description: Create a mailbox in WeldMail on your workspace's free WeldMail domain or on a domain you own, or connect your Outlook mailbox.
---

You create a mailbox on your workspace's free WeldMail domain or on your own domain, and it is ready to send and receive straight away. WeldSuite hosts it. A mailbox you already have at Outlook can be connected instead. {% .lead %}

{% callout title="Gmail and other mailboxes" %}
Outside WeldSuite, WeldMail connects to Outlook only. It does not connect to Gmail or other providers. To receive your domain's mail in WeldMail, move the domain's mail to WeldMail as described in [Use your own domain](/weldmail/custom-domain).
{% /callout %}

---

## Before you start

- You need permission to create mail accounts. If you do not see **Add Email**, ask a workspace admin. See [Team and permissions](/settings/team-and-permissions).
- Your plan sets how many mailboxes the workspace can have. When the limit is reached, **Add Email** is greyed out.

---

## Create a free WeldMail address

Every workspace has its own subdomain on `weldmail.eu`, such as `yourworkspace.weldmail.eu`. Addresses on it need no DNS set-up.

1. Open **Settings → Apps → WeldMail**. The **Accounts** tab opens.
2. Click **Add Email** and choose **WeldMail Address**.
3. Under **Choose your address**, type the part before the `@`, at least three characters. WeldMail checks it and shows **Address is available!** when you can have it.
4. Enter a **Display Name**: the name people see when you write to them.
5. Click **Create address**.

If your workspace has no mailbox yet, opening **WeldMail** takes you to the same choice.

{% callout title="Free addresses have a lower limit for new contacts" %}
Addresses on `weldmail.eu` share their reputation with other workspaces, so they can write first to at most 20 new people a day. Use your own domain for most business mail. See [Sending limits](/weldmail/sending-limits).
{% /callout %}

---

## Create an address on your own domain

Own domains are not included in plans for private use. The domain must be verified for WeldMail, or active in WeldHost. For a domain whose DNS WeldHost manages, WeldMail adds the mail records when you create the first mailbox. See [Use your own domain](/weldmail/custom-domain).

1. Open **Settings → Apps → WeldMail** and click **Add Email**.
2. Choose **Custom Domain Email**.
3. Under **Select Domain**, pick the domain. The list shows domains verified on the **Domains** tab and domains that are active in [WeldHost](/weldhost).
4. Enter the **Email Name**, the part before the `@`, and a **Display Name**.
5. Choose who can open the mailbox:
   - Switch on **Shared account** to let every workspace member read it.
   - Or leave it off and pick the **Assigned users** who can.
6. Click **Create Email**.

If no domain is ready, the dialog offers **Add your domain**, which opens the **Domains** tab.

---

## Connect an Outlook mailbox

You can read and send the mail of a Microsoft 365 or Outlook.com mailbox in WeldMail. The mailbox stays at Microsoft, and its mail also stays available in Outlook.

1. Open **Settings → Apps → WeldMail** and click **Add Email**.
2. Choose **Outlook** under **Connect an existing mailbox**.
3. Sign in with your Microsoft account and accept what WeldSuite asks for. Some organisations let only an administrator accept this.
4. You return to WeldMail. Mail from the last 30 days comes in first, then new mail as it arrives.

Good to know:

- Only you can open the mailbox, until you share it through **Manage Access**.
- What you send from WeldMail goes out through Microsoft and is also in **Sent Items** in Outlook. What you send from Outlook shows up under **Sent** in WeldMail.
- Reading, moving or deleting a message in WeldMail does not change it in Outlook, and the other way round.
- Outlook mailboxes do not feed WeldDesk or the WeldBooks inbox.
- If WeldMail shows **Signed out** next to the mailbox, open its menu and choose **Connect again**.

Microsoft is a service outside the EU. On the EU edition an administrator first switches it on under **Settings → Services outside the EU**. If **Outlook** is missing from the dialog, your installation has not set it up.

---

## Your default mailbox

With more than one mailbox, the account switcher at the top of the WeldMail sidebar lists them all.

- Click a mailbox to open it, or **All Accounts** to see every mailbox in one inbox.
- Click the star next to a mailbox (**Set as default**) to make it your default. WeldMail opens on your default mailbox. Without a default, it opens on the mailbox you used last.
- **Add account** in the switcher takes you to **Settings → Apps → WeldMail**.

---

## Change or delete a mailbox

On the **Accounts** tab, open a mailbox's menu:

| Action | What it does |
| --- | --- |
| **Edit account** | Change the **Display name** shown on outgoing mail, or keep mail in Trash and Spam [longer than 30 days](/weldmail/organize-mail#when-mail-is-deleted-for-good) |
| **Manage Access** | Choose who can open the mailbox, see [Shared mailboxes and groups](/weldmail/shared-mailboxes) |
| **AI Settings** | Set the instructions, tone and length WeldMail AI uses for this mailbox, see [WeldMail AI](/weldmail/ai) |
| **Delete account** | Remove the mailbox and all its mail from WeldSuite. This cannot be undone. The mail of an Outlook mailbox stays at Microsoft. |

---

## Troubleshooting

| Message | What to do |
| --- | --- |
| Microsoft did not accept the sign-in | Try again. If it keeps happening, ask your Microsoft 365 administrator whether WeldSuite is allowed. |
| **Address not available** | Someone already has it. Try another one. |
| You don't have a verified domain yet | Add the domain on the **Domains** tab and publish its DNS records. |
| The domain already has an inbound mail (MX) record | WeldMail can only receive a domain's mail when it is the domain's only mail provider. Remove the other MX record at your DNS provider and try again. |

---

## Next steps

- [Send and reply to email](/weldmail/send-email)
- [Use your own domain](/weldmail/custom-domain)
- [Shared mailboxes and groups](/weldmail/shared-mailboxes)
