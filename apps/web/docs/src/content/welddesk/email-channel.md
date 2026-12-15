---
title: Email channel
description: Connect a support email address, so emails to it land in the WeldDesk inbox and your replies go out from it.
---

Connect an address such as support@yourcompany.com to WeldDesk. Every email to it starts a conversation in the inbox, and your team's replies are sent from that same address. {% .lead %}

---

## Before you start

WeldDesk sends and receives email through WeldMail. You need one of these:

- A WeldMail account for the address, or
- A domain verified in WeldMail, so WeldDesk can create a new address on it.

To verify a domain, open the **Domains** page in WeldMail and publish its DNS records. See [WeldMail](/weldmail).

---

## Connect an address

1. Go to **Settings** → **Apps** → **WeldDesk** → **Email**.
2. Click **Connect Address**.
3. In **Add Email Address**, choose one of the two options:
   - **Existing Account**: pick a WeldMail account that isn't connected yet and click **Connect**.
   - **New Address**: type the part before the @, pick a verified domain and click **Connect Address**. The dialog shows the full address under **Will connect:**.

The address is listed with its **Mail account** and when it was **Connected**. Connect as many addresses as you need, for example one for support and one for billing.

If the dialog says **No verified domains available**, verify a domain in WeldMail first.

---

## How email conversations work

- An email to a connected address starts a new conversation in the inbox, with the subject as its title.
- When the customer replies to your answer, the reply lands in the same conversation.
- Your replies from the inbox go out as emails from the connected address.
- Internal notes are never emailed.

To see only email, click **Email** under **Channels** in the WeldDesk sidebar. Routing rules can send email to a team of its own: use the **Channels** condition. See [Teams, routing and assignment](/welddesk/routing-and-assignment).

---

## Disconnect an address

Open the menu on the address and click **Disconnect**. New emails to it no longer reach the inbox. Conversations that already came in stay where they are.

---

## Next steps

- [Handle conversations](/welddesk/handle-tickets)
- [Chat widget](/welddesk/chat-widget)
- [Phone channel](/welddesk/phone-channel)
