---
title: Shared mailboxes and groups
description: Let colleagues work from one mailbox, or set up a group address such as info@ that delivers to several mailboxes.
---

There are two ways to share email in WeldMail: give several people access to one mailbox, or create a group address that delivers a copy to each member's own mailbox. {% .lead %}

| | Shared mailbox | Group address |
| --- | --- | --- |
| What it is | One mailbox that several people open | An address with no mailbox of its own |
| Where the mail lands | In that one mailbox | In the mailbox of every member |
| Good for | A team that answers mail together, such as support@ | An address that several people should see, such as info@ |
| Set up in | **Accounts** tab | **Groups** tab |

Both are set up in **Settings → Apps → WeldMail** by members who may manage mailboxes, usually admins.

---

## Share a mailbox

1. Open **Settings → Apps → WeldMail**. The **Accounts** tab lists every mailbox.
2. Open the mailbox's menu and choose **Manage Access**.
3. Choose who can read it:
   - Switch on **Shared account** to let every member of the workspace open it.
   - Or leave it off and choose the **Assigned users** who can.
4. Click **Save**. If the change lets someone new read the mailbox, WeldSuite may ask you to confirm with your second factor.

A shared mailbox shows a **Shared** badge in the list. Everyone with access sees it in their account switcher in WeldMail.

{% callout title="Admins and private mailboxes" %}
Only the assigned users can read the mail in a mailbox that is not shared. Admins can always manage the mailbox, but can read its mail only while no one is assigned to it.
{% /callout %}

---

## Create a group address

A group needs at least one mailbox to deliver to. Its address can be on your workspace's free WeldMail domain or on one of your own verified domains.

1. Open **Settings → Apps → WeldMail** and choose the **Groups** tab.
2. Click **New group**.
3. Fill in the group:

| Field | What to enter |
| --- | --- |
| **Name** | Shown as the sender name when a member sends as the group, for example *Info* |
| **Group address** and **Domain** | The address, such as `info` on your domain |
| **Description** | What the group is for (optional) |
| **Member mailboxes** | The WeldMail mailboxes that receive its mail, up to 100 |

4. Choose the options:
   - **Members can send as this group**: members can pick the group address in **From** when they write or reply.
   - **Active**: an inactive group refuses incoming mail.
5. Click **Create group**.

Mail sent to the group address now arrives in each member's mailbox. Use the edit and delete buttons on a group's row to change or remove it. To pause a group without losing its settings, switch off **Active**. Deleting a group stops delivery to its address. Mail already delivered stays in the members' mailboxes.

---

## Send as a group

When **Members can send as this group** is on, a member writing a message opens **From** and picks the group under **Send as a group**. The recipient sees the group's name and address, and replies go back to the group.

If a member is removed from the group, or sending as the group is switched off, WeldMail refuses mail from that address and asks them to choose another sender.

---

## Next steps

- [Add an email address](/weldmail/connect-account)
- [Use your own domain](/weldmail/custom-domain)
- [Signatures](/weldmail/signatures)
