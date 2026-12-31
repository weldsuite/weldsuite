---
title: WeldMail AI
description: Let AI draft new emails and replies, rewrite your text, summarize long conversations, and label incoming mail in WeldMail.
---

WeldMail AI writes a first version of an email or a reply for you to check and send, rewrites what you wrote, summarizes long conversations, and can sort incoming mail under your labels. {% .lead %}

{% callout title="AI credits" %}
Drafts, replies, rewrites and summaries are charged to your workspace's AI credits. When the credits run out, WeldMail shows **Out of AI credits** with a **Top up** button for those who can buy more. Nothing is sent without you: AI only fills in the message, and you decide whether to send it.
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

## Get a draft answer ready

WeldMail can write the answer before you open the email. When someone asks something in a new email, a **Draft answer** appears under it. Nothing is sent until you press **Send**.

- **Send** sends the draft as it is, with your signature for replies.
- **Change** opens it in the reply box, where you can edit it and add files.
- **Remove draft** takes it away for everyone in the mailbox.

Draft answers can use your WeldKnow pages, from the teamspaces that are turned on [for customers](/weldknow/today#where-your-pages-may-be-used). Under such a draft you see which pages it used.

Where WeldMail doesn't know something, such as a date or a price, the draft has a part between square brackets. Fill that in with **Change** first.

Newsletters, automatic messages, spam and emails that ask nothing get no draft. If **Ready for you** is on, emails with a draft answer also show on your Home page.

Draft answers are off until you switch on **Write draft answers** in the mailbox's AI settings, see below. They use AI credits: a little to check each email a person sends you, and more for each draft.

---

## Read the summary of a long conversation

When you open a conversation of four or more messages, WeldMail shows a short **Summary** above it: one sentence on what it is about, then a few points on what was agreed and what is still open. Click **Summary** to fold it down to one line, or the arrows on the right to **Summarize again**.

{% figure src="/images/help/weldmail-summary.png" alt="A WeldMail conversation of four messages about a delivery schedule, with an AI summary above it that says what was agreed and what is still open" caption="The summary sits above the conversation." /%}

The summary is made the first time someone opens the conversation and kept for everyone in the mailbox. After a new message, the next person to open the conversation gets a new one. Drafts and mail in the trash or in spam are left out.

Summaries are on for every mailbox. To stop them, switch off **Summarize long conversations** in the mailbox's AI settings, see below.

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
| **Summarize long conversations** | Whether conversations of four or more messages get a summary |
| **Write draft answers** | Whether new emails that ask something get a draft answer. Off by default |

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
