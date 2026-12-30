---
title: Inbox
description: See which customers need attention today, such as an overdue invoice or an unhappy support rating, and follow up by email, task or call.
---

**Inbox** in the WeldCRM sidebar lists what happened around your customers, each with a next step. You decide what to do: WeldCRM never emails or calls a customer by itself. {% .lead %}

{% figure src="/images/help/weldcrm-inbox.png" alt="The WeldCRM Inbox with an overdue invoice, an interested reply, a deal that stands still, an unhappy support rating, a stalled signature request and a company using the product less, with the interested reply opened beside the list and its next steps at the bottom" caption="The list says what happened; the page beside it suggests a next step." /%}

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

Your [own rules](#make-your-own-rules) add more.

A signal is about a person or company in WeldCRM. If the customer is not in WeldCRM, nothing shows up.

The number next to **Inbox** in the sidebar is how many signals you can still follow up.

---

## Usage of your own product

If you measure your own product with [WeldPanel](/weldpanel), the Inbox also shows who uses it much more or much less. WeldPanel compares the last seven days with the four weeks before, once a day. You see a signal when the change is at least 25% and larger than that customer's normal ups and downs.

WeldPanel needs to know which customer it measures:

- **Companies**: your product tells WeldPanel which [group](/weldpanel/users) a user belongs to, and that group matches a company in WeldCRM or you linked it yourself.
- **People**: off until you turn it on under **Settings → Apps → WeldCRM → Inbox** with **Usage of individual people**. Say in your privacy notice that you do this. Only people who agreed to be measured are included, and you never see that one person uses your product less.

If someone doesn't want this, open their signal and choose **Stop usage signals about this person** from the menu at the top right. You find it back under **Done**, where **Put back** turns the signals on again.

You need access to people in WeldPanel to see these signals. The draft email doesn't mention that you looked at someone's usage.

---

## Follow up

Click a signal to open it beside the list. The buttons at the bottom of its page are the steps you can take, the suggested one first. You can also right-click a signal in the list for the same choices.

- **Send email** opens a draft you can edit. The signal moves to **Done** when you send the email, not before.
- **Create task** opens a task with a title, the customer and tomorrow as the due date already filled in. The signal moves to **Done** when you save the task.
- **Call** calls the customer. You don't see it for someone marked **Do not call**, or without a phone number.
- **Snooze**, at the top right of the page, hides the signal until tomorrow, for three days or for a week. Find it under **Snoozed**.
- **Mark as done**, the check mark at the top left, is for when you handled it another way.
- **Dismiss**, in the menu at the top right, removes it. Click **Undo** in the message to bring it back. The same thing stays quiet for 30 days.

When a signal is handled, the next one opens.

Some signals go away by themselves: when the invoice is paid, the reply is answered, the conversation is resolved or a company's usage is back to normal. A signal nobody handles disappears after 30 days, and one about an unhappy customer or more usage after 14.

The list starts on **To do**. Switch to **Snoozed** or **Done** at the top right of the list. **Done** shows who handled what. Open a signal there and click **Put back** to reopen it. Handled signals are kept for 90 days; a choice to stop usage signals about someone stays.

---

## Who sees what

You see a signal only when you can open both the customer and what it is about. Someone without access to invoices doesn't see overdue invoices, and someone who sees only their own customers sees only signals about those.

Click **Filter** and turn on **Only my customers** to see just the people and companies you own.

---

## Choose what the Inbox shows

Go to **Settings → Apps → WeldCRM → Inbox** and turn a kind of signal off to hide it for everyone. You need permission to manage settings.

---

## Make your own rules

Add a rule for what you want to follow up yourself. Click **Filter** above the list and then **Make your own rules**, or go to **Settings → Apps → WeldCRM → Inbox**. You need permission to manage settings.

{% figure src="/images/help/weldcrm-inbox-rules.png" alt="The Inbox settings with three own rules, each with a switch and buttons to edit and delete it, a suggested rule and the Add rule button" caption="Your own rules are below the built-in signals." /%}

1. Pick a suggestion, or click **Add rule**.
2. Under **What to look for**, choose what the rule watches, and after how many days.
3. Narrow it down if you want, for example to one company status, one pipeline, or deals and quotes above an amount. The form shows how many the rule finds right now.
4. Choose the next step the Inbox suggests: an email, a task or a call. You can write your own email or task title.
5. Give the rule a name and click **Save rule**.

{% figure src="/images/help/weldcrm-inbox-rule.png" alt="The Add rule form, set to quotes without an answer after 7 days that are worth at least 1000, with an email as the next step" caption="The form shows how many quotes the rule finds before you save it." /%}

| What to look for | Finds |
| --- | --- |
| **Nobody was in touch** | Companies or people without an email, call, meeting or support conversation for a number of days |
| **A deal stands still** | Open deals that stay on the same stage |
| **A deal should close soon** | Open deals with an expected close date coming up |
| **A deal is past its close date** | Open deals that should have closed already |
| **A deal was won** | Won deals, a number of days later, to ask how it is going |
| **A quote has no answer** | Quotes you sent that were not accepted or declined |
| **A quote expires soon** | Quotes without an answer that are almost no longer valid |
| **A date is coming up** | Companies, people or deals with a date in a [custom field](/settings/custom-fields), such as the end of a contract |

WeldCRM checks your rules right after you save them, and then once a day. What a rule finds leaves the Inbox by itself when it no longer applies, for example when someone calls the customer or the deal moves on. **Filter** above the list has your rules by name.

Good to know:

- You can have up to 20 rules. Each shows at most 50 signals at a time; the next ones follow when you handle those.
- A signal you handled or dismissed stays quiet for 30 days.
- One of these signals that nobody handles comes back after 30 days while the rule still applies.
- You can't change what a rule looks for once it is saved. Add a new rule instead.
- Turning a rule off or deleting it removes what it found from the Inbox. Handled signals stay under **Done**.

---

## Next steps

- [Companies and people](/weldcrm/manage-contacts)
- [Tasks and notes](/weldcrm/tasks-and-notes)
- [WeldCRM settings](/weldcrm/settings)
