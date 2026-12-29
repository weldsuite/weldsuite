---
title: Send and reply to email
description: Read conversations, write new mail, reply and forward, attach files, schedule a message for later and get a reminder when nobody replies in WeldMail.
---

Read your mail as conversations, write new messages, and answer from the conversation itself. {% .lead %}

---

## Read mail

1. Open **WeldMail** from the app rail.
2. Pick a folder in the sidebar, such as **Inbox**.
3. Click a conversation in the list to read it.

A conversation shows every message in it, the newest at the bottom. Earlier text that a message quotes is folded away; click **Show quoted text** to see it.

- **The sender**: click the sender's name to open their contact panel, with what WeldCRM knows about them.
- **Attachments** are listed under the message. Click one to download it.
- **Calendar invites** show the event with **Add to Weld Calendar**, which puts it in your WeldCalendar.

### Safe attachments and links

WeldMail scans every attachment for viruses when the message arrives.

| Attachment label | What it means |
| --- | --- |
| **Virus found** | The file contains a virus. It is blocked and cannot be downloaded, and the message is moved to **Spam**. |
| **Scanning…** | The scan is not finished. Try again in a few minutes. |
| **Couldn't be scanned** | The file could not be checked. Only open it if you trust the sender. |

When you click a link in a message, WeldMail checks it first. A link that is known to be dangerous is blocked, and a suspicious one shows a warning with **Go back** and **Open anyway**. A banner at the top of the message warns about suspicious or dangerous links.

### Phishing and unverified senders

A message whose sender calls itself a well-known company, such as a bank, PayPal or Microsoft, but that was not sent from that company's own verified domain is probably phishing. WeldMail moves it to **Spam** and shows a red **This message is probably phishing** banner that names the domain it really came from. Don't click its links, open its attachments or reply with passwords, codes or payment details.

WeldMail also looks for other signs of phishing and shows a **Be careful with this message** banner that says what is wrong:

- the name of a colleague or contact, on an address that isn't theirs
- a domain that looks like yours, such as `acrne.com` for `acme.com`
- your own domain, on mail that failed the check that proves it
- a reply address on another domain than the sender's
- a link that shows one address and opens another
- a file that can run a program, contain macros or open a web page
- a sender one of your colleagues reported

One sign gives a warning, except a different reply address: newsletters and booking sites use those too, so it only counts together with another sign. When the signs together make phishing almost certain, the banner turns red and the message goes to **Spam**.

To report a message, open its menu and choose **Report phishing**. WeldMail moves it to **Spam**, blocks the sender in that mailbox and warns your colleagues about later mail from the address. If the address was forged or belongs to your own workspace, the message moves but nobody is blocked. Reported the wrong message? Choose **Not spam** in **Spam** to undo it.

If someone you know keeps getting the warning, such as a colleague who writes from a private address, make a [rule](/weldmail/organize-mail#rules) for that address with **never send to spam**.

An owner or admin sets how strict the checks are in **Settings → Apps → WeldMail**, on the **Security** tab:

| Level | What it does |
| --- | --- |
| **Relaxed** | Shows a warning, but never moves mail to **Spam** for these signs |
| **Standard** | Shows a warning, and moves mail to **Spam** when it is almost certainly phishing. This is the default. |
| **Strict** | Moves mail to **Spam** at the first strong sign, and also points out weaker signs and senders who never wrote to you before |

The arrow next to the recipients shows the message's details. Under **Security** you see the sender checks: SPF, DKIM and DMARC. **Sender not verified** means none of them passed, so anyone could have sent the message under that name. WeldMail moves such mail to **Spam** too: nearly every real sender passes at least one of these checks. If a message you expected lands there, open it in **Spam** and choose **Not spam**: WeldMail moves it back and remembers the sender for that mailbox, so their next messages aren't moved to **Spam** again. That doesn't cover a message that fails DMARC, which means someone else may be sending under the address, or one that poses as a well-known company: those can still land in **Spam**.

This doesn't apply to someone you are already writing with: a reply in an existing conversation stays where it is.

---

## Reply or forward

{% video src="/videos/help/weldmail-reply-to-email.mp4" poster="/videos/help/weldmail-reply-to-email.jpg" title="How to reply to an email in WeldMail" caption="Open a message, click Reply, write your response, and send it." /%}

1. Open the conversation.
2. Click **Reply**, **Reply All** or **Forward** below the last message.
3. Write your text in the box that opens.
4. Click **Send email**.

The message you answer is quoted under your reply. To send a message on as an attached file instead, right-click it in the list and choose **Forward as attachment**.

A reply you leave unfinished is kept as a draft under the message it answers. Click it to carry on.

---

## Write a new message

{% video src="/videos/help/weldmail-send-email.mp4" poster="/videos/help/weldmail-send-email.jpg" title="How to send an email in WeldMail" caption="Compose a message, pick a recipient from your contacts, and send it." /%}

1. Click **Compose** above the message list.
2. Check the **From** address. With more than one mailbox, pick the one to send from. Group addresses you may send as are listed under **Send as a group**.
3. Type the recipients in **To**. Start typing a name to pick a contact. Click **Cc** or **Bcc** to add those fields.
4. Add a subject and write your message.
5. Click **Send email**, or press Ctrl+Enter.

{% figure src="/images/help/weldmail-compose.png" alt="Compose email panel with From set to Alex Morgan, jamie.rivera@example.com in To, the subject Project kickoff next week and a short message, with Send email at the bottom right" caption="A new message with a recipient, subject and text, ready to send." /%}

The toolbar under the message formats text (bold, lists, colours, alignment), inserts links, attaches files, inserts an [email template](/weldmail/templates) and picks a [signature](/weldmail/signatures). A message and its attachments together can be at most 5 MB.

WeldMail saves your message as a draft while you write. Close it with **Save and close draft** to finish it later from **Drafts**, or **Delete draft** to throw it away.

---

## Schedule a message

1. Write the message as usual.
2. Click the **Schedule** button in the toolbar.
3. Pick a day in the calendar and set the **Time**. You can schedule up to a year ahead.
4. The send button now shows the time you picked. Click it to schedule the message.

To send right away after all, open **Schedule** again and choose **Remove schedule**.

Scheduled messages wait in **Scheduled** until they go out. Open one to change it:

- **Reschedule** picks a new time.
- Cancelling it asks **Cancel scheduled email?** Choose **Move to Drafts** to edit it and send it later, or **Keep scheduled**.

{% callout title="Attachments and cancelled messages" %}
Drafts cannot hold attachments yet. When you cancel a scheduled message with attachments, it goes back to **Drafts** without them, so attach them again before you send it.
{% /callout %}

---

## Get a reminder when nobody replies

1. Write a new message, a reply or a forward as usual.
2. Click the bell, **Remind me if nobody replies**, in the toolbar.
3. Pick after how many days, from 1 to 30. For a scheduled message the days count from when it goes out.
4. Send or schedule the message.

If nobody has answered by then, you get a notification and the conversation comes back to the top of your **Inbox**. A reply cancels the reminder. Automatic answers, such as an out-of-office message, do not count as a reply.

The open conversation shows when your reminder comes. Click **Remove reminder** there to drop it. Reminders are your own: in a shared mailbox, colleagues do not see yours, but the conversation comes back to the inbox for everyone.

---

## When a message is not sent

If WeldMail cannot send a message, it tells you why and keeps the message open, so nothing you wrote is lost. The most common reasons are a [sending limit](/weldmail/sending-limits), a recipient address that does not exist, or an address on your own domain whose DNS records are not verified yet. See [Use your own domain](/weldmail/custom-domain).

---

## Next steps

- [Organize your mail](/weldmail/organize-mail)
- [Signatures](/weldmail/signatures)
- [Email templates](/weldmail/templates)
- [WeldMail AI](/weldmail/ai)
