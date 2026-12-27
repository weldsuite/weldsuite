---
title: Inbox
description: See which customers need attention today, such as an overdue invoice or an unhappy support rating, and follow up by email, task or call.
---

**Inbox** in the WeldCRM sidebar lists what happened around your customers, each with a next step. You decide what to do: WeldCRM never emails or calls a customer by itself. {% .lead %}

{% figure src="/images/help/weldcrm-inbox.png" alt="The WeldCRM Inbox with an overdue invoice, an interested reply, an unhappy support rating, a stalled signature request and a company using the product less, each with a button for the next step" caption="Each row says what happened and suggests a next step." /%}

---

## What shows up

| Signal | When | First suggestion |
| --- | --- | --- |
| **Overdue invoice** | An invoice in WeldBooks is past its due date and not paid | Send an email |
| **Signature request stalled** | Someone declined a WeldSign request, or it expired before they signed | Call |
| **Interested reply** | A prospect answers a WeldReach email with interest or asks for a meeting | Open the reply |
| **Unhappy customer** | A customer rates a WeldDesk conversation 1 or 2 out of 5 | Create a task |
| **Support is late** | A WeldDesk conversation has missed its response target | Open the conversation |
| **More usage** | A customer used your own product much more in the last seven days than usual | Send an email |
| **Less usage** | A company used your own product much less in the last seven days than usual | Create a task |

A signal is about a person or company in WeldCRM. If the customer is not in WeldCRM, nothing shows up.

The number next to **Inbox** in the sidebar is how many signals you can still follow up.

---

## Usage of your own product

If you measure your own product with [WeldPanel](/weldpanel), the Inbox also shows who uses it much more or much less. WeldPanel compares the last seven days with the four weeks before, once a day. You see a signal when the change is at least 25% and larger than that customer's normal ups and downs.

WeldPanel needs to know which customer it measures:

- **Companies**: your product tells WeldPanel which [group](/weldpanel/users) a user belongs to, and that group matches a company in WeldCRM or you linked it yourself.
- **People**: off until you turn it on under **Settings → Apps → WeldCRM → Inbox** with **Usage of individual people**. Say in your privacy notice that you do this. Only people who agreed to be measured are included, and you never see that one person uses your product less.

If someone doesn't want this, open the menu on their signal and choose **Stop usage signals about this person**. You find it back under **Done**, where **Put back** turns the signals on again.

You need access to people in WeldPanel to see these signals. The draft email doesn't mention that you looked at someone's usage.

---

## Follow up

Click the button on a row, or open the menu next to it for the other steps:

- **Send email** opens a draft you can edit. The signal moves to **Done** when you send the email, not before.
- **Create task** opens a task with a title, the customer and tomorrow as the due date already filled in. The signal moves to **Done** when you save the task.
- **Call** calls the customer. You don't see it for someone marked **Do not call**, or without a phone number.
- **Snooze** hides the signal until tomorrow, for three days or for a week. Find it under **Snoozed**.
- **Mark as done** is for when you handled it another way.
- **Dismiss** removes it. Click **Undo** in the message to bring it back. The same thing stays quiet for 30 days.

Some signals go away by themselves: when the invoice is paid, the reply is answered, the conversation is resolved or a company's usage is back to normal. A signal nobody handles disappears after 30 days, and one about an unhappy customer or more usage after 14.

**Done** shows who handled what. Click **Put back** to reopen a signal. Handled signals are kept for 90 days; a choice to stop usage signals about someone stays.

---

## Who sees what

You see a signal only when you can open both the customer and what it is about. Someone without access to invoices doesn't see overdue invoices, and someone who sees only their own customers sees only signals about those.

Turn on **Only my customers** to see just the people and companies you own.

---

## Choose what the Inbox shows

Go to **Settings → Apps → WeldCRM → Inbox** and turn a kind of signal off to hide it for everyone. You need permission to manage settings.

---

## Next steps

- [Companies and people](/weldcrm/manage-contacts)
- [Tasks and notes](/weldcrm/tasks-and-notes)
- [WeldCRM settings](/weldcrm/settings)
