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

Emails to a connected account become conversations your team reads, so for an account that is not shared WeldSuite may ask you to confirm with your second factor. The address is listed with its **Mail account** and when it was **Connected**. Connect as many addresses as you need, for example one for support and one for billing.

If the dialog says **No verified domains available**, verify a domain in WeldMail first.

---

## How email conversations work

- An email to a connected address starts a new conversation in the inbox, with the subject as its title.
- When the customer replies to your answer, the reply lands in the same conversation.
- Your replies from the inbox go out as emails from the connected address.
- Internal notes are never emailed.

An email conversation reads like a thread in WeldMail. The newest email is open at the bottom, and earlier ones are one line each: click one to open or close it. Click the arrow after **to** to see who an email came from, who it went to, and its subject. Internal notes are tinted yellow and marked **Internal note**.

To see only email, click **Email** under **Channels** in the WeldDesk sidebar. Routing rules can send email to a team of its own: use the **Channels** condition. See [Teams, routing and assignment](/welddesk/routing-and-assignment).

---

## Reply, reply all and forward

Under the newest email are the buttons to answer it:

- **Reply** opens the reply box with the customer in **To**. Click **Cc** to copy someone in.
- **Reply All** shows when the customer's email also went to other people. It fills in **Cc** with them, without your support address. Remove anyone you don't want to copy in.
- **Forward** sends the newest email on to anyone you type in **To**, from your support address, with the email's attachments. Add a message above it if you like. The customer doesn't see a forward: the conversation gets a line, with a lock, saying who you forwarded it to.
- **Internal note** opens the box for a note to your team.

To switch between reply, reply all and forward without losing what you've written, click the arrow next to the icon at the start of the **To** row.

---

## Disconnect an address

Open the menu on the address and click **Disconnect**. New emails to it no longer reach the inbox. Conversations that already came in stay where they are.

---

## Next steps

- [Handle conversations](/welddesk/handle-tickets)
- [Chat widget](/welddesk/chat-widget)
- [Phone channel](/welddesk/phone-channel)
