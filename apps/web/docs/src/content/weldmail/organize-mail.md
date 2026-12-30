---
title: Organize your mail
description: Use folders, labels, stars, snooze, the filter, spam controls and subscriptions to keep your WeldMail inbox under control.
---

Keep your inbox to what still needs you: archive what is done, label what belongs together, snooze what can wait and find anything with the filter. {% .lead %}

---

## Folders

| Folder | What is in it |
| --- | --- |
| **Inbox** | New conversations |
| **Promotions** | Newsletters and marketing mail, sorted out of your inbox automatically |
| **Starred** | Conversations you starred |
| **Sent** and **Drafts** | What you sent, and what you have not sent yet |
| **Scheduled** | Messages waiting to be sent at a set time |
| **Snoozed** | Conversations hidden until their snooze ends |
| **Important** | Conversations you marked as important |
| **All Mail** | All your mail in one list |
| **Archive** | Conversations you archived or marked as done |
| **Spam** and **Trash** | Unwanted and deleted mail, [deleted for good after 30 days](#when-mail-is-deleted-for-good) |

The less-used folders are under **More** in the sidebar.

---

## Act on a conversation

Open a conversation and use the buttons at the top:

- **Mark as done** (the tick) archives the conversation and opens the next one.
- The star adds or removes a star.
- **Archive conversation** moves it out of the inbox into **Archive**.
- **Delete conversation** moves it to **Trash**.
- **More actions** holds **Pin**, **Snooze** and the labels.
- The menu next to the sender holds **Mute**, **Filter messages like this**, **Block sender** and more.

You can also right-click a conversation in the list for **Reply**, **Forward**, **Archive**, **Delete**, **Mark as read**, **Snooze**, **Move to**, **Label as**, **Mute**, **Find emails from sender**, **Star** and **Pin**.

Pinned conversations stay at the top of the list.

---

## Labels

Labels group conversations by client, project or anything else. A conversation can have several labels, and each mailbox has its own.

1. In the sidebar, under **Labels**, click **Add label**. If you already have labels, point at **Labels** and click the **+** next to it.
2. Enter a **Name** and pick a colour.
3. Click **Create**.

{% video src="/videos/help/weldmail-organize-mail.mp4" poster="/videos/help/weldmail-organize-mail.jpg" title="How to sort your email with labels" caption="Click Add label, give the label a name and a colour, then right-click an email and choose Label as." /%}

To label a conversation, drag the label from the sidebar onto it, or choose **Label as** in its menu. Click a label in the sidebar to see its conversations. Remove a label with the cross on its badge at the top of the conversation.

To rename, recolour or delete a label, open its menu in the sidebar. **Settings → Apps → WeldMail → Labels** lists the labels of your default mailbox with **Quick rename**, **Edit label settings** and **Delete label**. Deleting a label removes it from every conversation, but not the conversations themselves.

AI can also apply a label to incoming mail automatically. See [WeldMail AI](/weldmail/ai).

---

## Mute a conversation

Choose **Mute** for a conversation you no longer want to follow. It moves to **Archive**, and new replies go there too, without a notification. A muted conversation shows a crossed-out bell in the list and **Muted** at the top when you open it.

Choose **Unmute** to bring it back to the inbox.

---

## Rules

Rules file, label or block incoming mail as it arrives. Set them per mailbox in **Settings → Apps → WeldMail → Rules**.

1. Choose the mailbox and click **Create rule**.
2. Enter a **Name**.
3. Under **When incoming mail matches**, set what to look at (**From**, **To**, **Cc**, **Subject**, **Body** or **Attachment**). With more than one condition, choose whether all or any of them must match.
4. Under **Then**, pick what happens: add or remove a label, move to a label, archive, mark as read, star, mark as spam, never send to spam, or move to trash.
5. Turn on **Stop applying other rules** if the rules after this one should leave the message alone.
6. Click **Save**.

The switch on a rule turns it off without deleting it. Rules do not change mail you already have.

To start from a message, choose **Filter messages like this** in its menu: the rule opens with the sender filled in.

---

## Snooze

Snooze hides a conversation until you are ready for it. It comes back to your inbox when the snooze ends.

1. Open the conversation and choose **More actions → Snooze**, or right-click it in the list.
2. Pick **Later today (1 hour)**, **Later today (4 hours)**, **Tomorrow morning** or **Next week**.

Snoozed conversations wait in **Snoozed**. Choose **Unsnooze** to bring one back now.

---

## Find mail

Type in the search box above the message list to search the folder you are in.

For more precise searches, click the filter button next to it. You can combine:

| Field | Finds |
| --- | --- |
| **From**, **To**, **Subject** | Mail from or to an address, or with words in the subject |
| **Has the words**, **Doesn't have** | Mail that contains, or leaves out, certain words |
| **Size** | Mail larger or smaller than a size you set |
| **Date within** | Mail within a period around a date |
| **Has attachment** | Only mail with attachments |

Click **Search** to apply the filter and **Clear all filters** to start over. The same panel has **Mark all as read**, which marks every conversation in the folder as read, also the ones further down the list.

**Find emails from sender**, in the right-click menu of a conversation, lists everything from that sender.

---

## Spam and blocked senders

WeldMail moves likely spam and phishing to **Spam** on its own (see [Phishing and unverified senders](/weldmail/send-email#phishing-and-unverified-senders)). In a message's menu:

- **Mark as spam** moves the conversation to **Spam**. In **Spam**, **Not spam** moves it back and remembers the sender for that mailbox, so later mail from that address stays out of **Spam**, and a block on the address is lifted. Moving a message from **Spam** to the inbox does the same. Mail that fails DMARC or poses as a well-known company can still land in **Spam** (see [Phishing and unverified senders](/weldmail/send-email#phishing-and-unverified-senders)).
- **Block sender** sends all future mail from that address straight to **Spam**.
- **Report phishing** moves the message to **Spam**, blocks its sender and warns your colleagues about them (see [Phishing and unverified senders](/weldmail/send-email#phishing-and-unverified-senders)).
- **Report spam and unsubscribe** marks it as spam and asks the sender to stop, for newsletters that offer an unsubscribe.

### When mail is deleted for good

Mail that has been in **Trash** or **Spam** for 30 days is deleted for good, with its attachments. Moving a conversation out in time keeps it. In **Trash**, **Delete permanently** removes a message right away. Neither can be undone.

Many companies must keep business email for years for the tax office. If yours does, turn this off for a mailbox: go to **Settings → Apps → WeldMail**, open the mailbox's menu, choose **Edit account** and turn on **Keep mail in Trash and Spam**. **Delete permanently** still deletes. When you turn the setting off again, mail that has been there longer than 30 days is deleted that night.

---

## Subscriptions

**Subscriptions**, under **More** in the sidebar, lists the newsletters and mailing lists that send to a mailbox, with how many emails each sent.

1. Choose the **Mailbox**.
2. Click **Scan mailbox** to find the subscriptions in mail you already have. New ones appear by themselves as they arrive.
3. Click **Unsubscribe** next to a sender.

Depending on the sender, WeldMail unsubscribes you directly, sends an unsubscribe request from your mailbox, or opens the sender's unsubscribe page for you to finish. Use the **Subscribed** and **Unsubscribed** filters to see where you stand. Newsletters also show an **Unsubscribe** button next to the sender when you read them.

---

## Turn an email into a task

1. Right-click the conversation in the list and choose **Add to Tasks**.
2. Check the **Title** and pick a **Project**, or leave **No project**.
3. Click **Create task**.

The task is assigned to you in [WeldFlow](/weldflow) and links back to the email. You need permission to create tasks.

---

## Next steps

- [WeldMail AI](/weldmail/ai)
- [Shared mailboxes and groups](/weldmail/shared-mailboxes)
- [Send and reply to email](/weldmail/send-email)
