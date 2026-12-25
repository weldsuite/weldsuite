---
title: Add an email address
description: Create a mailbox in WeldMail on your workspace's free WeldMail domain or on a domain you own.
---

Every mailbox in WeldMail is hosted by WeldSuite. You create one on your workspace's free WeldMail domain or on your own domain, and it is ready to send and receive straight away. {% .lead %}

{% callout title="Gmail and Microsoft 365 mailboxes" %}
WeldMail does not connect to mailboxes hosted elsewhere, such as Gmail or Microsoft 365. To receive your domain's mail in WeldMail, move the domain's mail to WeldMail as described in [Use your own domain](/weldmail/custom-domain).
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
| **Delete account** | Remove the mailbox and all its mail. This cannot be undone. |

---

## Troubleshooting

| Message | What to do |
| --- | --- |
| **Address not available** | Someone already has it. Try another one. |
| You don't have a verified domain yet | Add the domain on the **Domains** tab and publish its DNS records. |
| The domain already has an inbound mail (MX) record | WeldMail can only receive a domain's mail when it is the domain's only mail provider. Remove the other MX record at your DNS provider and try again. |

---

## Next steps

- [Send and reply to email](/weldmail/send-email)
- [Use your own domain](/weldmail/custom-domain)
- [Shared mailboxes and groups](/weldmail/shared-mailboxes)
