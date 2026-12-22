---
title: WeldMail AI
description: Let AI draft new emails and replies, rewrite your text, and label incoming mail in WeldMail.
---

WeldMail AI writes a first version of an email or a reply for you to check and send, rewrites what you wrote, and can sort incoming mail under your labels. {% .lead %}

{% callout title="AI credits" %}
Drafts, replies and rewrites are charged to your workspace's AI credits. When the credits run out, WeldMail shows **Out of AI credits** with a **Top up** button for those who can buy more. Nothing is sent without you: AI only fills in the message, and you decide whether to send it.
{% /callout %}

---

## Write a new email with AI

1. Click **Compose**.
2. Click **Write with AI** at the bottom of the message.
3. Describe the email, for example *Ask Anna to move our meeting to Thursday*. Or click the **+** for **Prompt ideas** such as **Ask to meet next week** or **Follow up on my last email**.
4. Optionally set the **Tone** (**Professional**, **Friendly**, **Casual**) and **Length** (**Short**, **Medium**, **Long**). **Automatic** uses the defaults of the mailbox.
5. Press Enter, or click the send arrow.

The draft appears in the message, ready to edit. Add the recipients if you have not yet, read it through, and send it as usual.

---

## Rewrite your own text

Write your text first. Then open **Write with AI**, click the menu for **Rewrite what you wrote** and pick one:

- **Improve the writing**
- **Make it shorter** or **Make it longer**
- **Make it more formal** or **Make it friendlier**

The rewrite replaces your text. Your signature stays as it is.

---

## Reply with Auto Draft

1. Open the conversation.
2. Click **Auto Draft** below the last message.

WeldMail reads the conversation and writes a reply in the reply box. Below it, type what to change, for example *mention that the invoice is attached*, and press Enter to have it rewritten. Click **Insert** to keep the reply and edit it yourself, then send it.

You can also open a normal reply and use **Write with AI** in it, as for a new email.

---

## Set the AI defaults of a mailbox

Every mailbox has its own defaults for AI drafts. Members who may manage mailboxes, usually admins, set them in **Settings → Apps → WeldMail**:

1. On the **Accounts** tab, open the mailbox's menu and choose **AI Settings**.
2. Fill in what you want:

| Setting | What it does |
| --- | --- |
| **Custom Instructions** | Rules for every draft, such as *Always reply in Dutch* or how to sign off |
| **Default Tone** | **Professional**, **Friendly** or **Casual** |
| **Default Length** | **Short**, **Medium** or **Long** |
| **Model Preference** | **Use workspace default**, or one of the AI models your workspace allows |

3. Click **Save**.

---

## Label incoming mail automatically

A label can apply itself to new mail as it arrives.

1. Create or edit a label: in the sidebar from the label's menu, or in **Settings → Apps → WeldMail → Labels**.
2. Switch on **AI Auto-Labeling** (called **Agent Auto-Labeling** in the sidebar).
3. Under **Keywords**, enter words separated by commas if some words always mean the label. A message with one of them in the subject, body or sender gets the label without AI and without credits. Keywords match whole words, in any casing: *invoice* does not match *invoiced*.
4. Under **AI Description (optional)**, describe in plain words which mail belongs under the label, for example *invoices, payment confirmations and receipts*. AI judges each new message against it. Without a description, only the keywords apply the label.
5. Set the **Minimum Confidence**: AI applies the label only when it is at least this sure. Without a setting, it is 70%.
6. Save the label.

On the **Labels** tab, labels with automatic labeling on carry an AI mark. Automatic labels only apply to mail that arrives after you switch them on.

---

## Next steps

- [Organize your mail](/weldmail/organize-mail)
- [Send and reply to email](/weldmail/send-email)
- [WeldMail overview](/weldmail)
