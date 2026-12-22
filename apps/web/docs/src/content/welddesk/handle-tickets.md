---
title: Handle conversations
description: Find, assign, answer and close customer conversations in the WeldDesk inbox.
---

The inbox is where your team answers customers. Pick up a conversation, reply or leave a note for your colleagues, and close it when the customer is helped. {% .lead %}

{% video src="/videos/help/welddesk-handle-tickets.mp4" poster="/videos/help/welddesk-handle-tickets.jpg" title="How to handle a support conversation in WeldDesk" caption="Open a conversation, assign it to yourself, reply to the customer, add an internal note, and close it." /%}

---

## Open the inbox

1. Open **WeldDesk** from the app rail. The inbox opens on **All open**.
2. Pick a view in the sidebar:
   - **All open**: every open conversation.
   - **Assigned to me**: the conversations you own.
   - **Unassigned**: conversations nobody owns yet.
   - **Chat**, **Email** or **Phone**: only the conversations from that channel.
3. Click a conversation in the list to read it.

Each row shows who the customer is, the latest message and a few badges:

| Badge | Meaning |
| --- | --- |
| SLA badge | The next SLA target and how much time is left, or that it is overdue. See [SLA policies](/welddesk/sla-policies). |
| **Urgent** or **High** | The ticket's priority. |
| Ticket type and tags | The ticket's type and up to two of its tags. |
| **Email** or **Phone** | The channel, when it isn't chat. |
| **Unassigned** | Nobody owns the conversation yet. |
| **Waiting for reply** | The customer wrote last and is waiting for your team. |

---

## Filter and sort the list

Click **Filter** above the list to narrow it down:

| Filter | Options |
| --- | --- |
| **State** | **Open** or **Closed** |
| **Assign** | **All**, **Your inbox** or **Unassigned** |
| **Sort** | **Newest**, **Oldest**, **Waiting longest** or **Next SLA target** |
| **Priority** | **Urgent**, **High**, **Medium**, **Low** or **No priority** |
| **Type**, **Team**, **Tags** | One ticket type, team or tag, or **Any** |

Use the search box above the list to find a conversation.

---

## Assign a conversation

Give each conversation an owner, so your team knows who is on it.

1. Open the conversation.
2. Click **Actions** in the header and point to **Assign**.
3. Click **Assign to me**, or click a teammate's name. Typing the first letters of a name jumps to it.

**Assign** then shows who has the conversation, with a check next to their name. To give it back to the team, click **Unassign** at the bottom. If your workspace hands out conversations automatically, new ones are already assigned when they arrive. See [Teams, routing and assignment](/welddesk/routing-and-assignment).

---

## Reply to the customer

1. Type your answer in the box at the bottom of the conversation.
2. Press **Enter** or click **Send reply**. Press **Shift** + **Enter** for a new line.

The customer gets your reply on the channel they used: in the chat widget, or by email from your support address.

To add files, click **Attach file**. You can attach up to 10 files of at most 10 MB each, such as images, PDFs, Word and Excel files.

### Use a saved reply

Saved replies are answers your team writes once and reuses.

1. Click **Saved replies** in the reply box, or type `/` in an empty box.
2. Search for the reply and click it, or move to it with the arrow keys and press **Enter**. It is added to the box, with the customer's name and other details filled in.
3. Check the text and send it.

If you know a reply's shortcut, type `/` followed by the shortcut and press **Enter**. If a detail can't be filled in, WeldDesk tells you which one, so you can complete it before sending.

### Find a help article

1. Click **Knowledge** in the reply box.
2. Look under **Suggested for this conversation**, or search for an article.
3. Click an article to add its link to your reply. You can also move through the list with the arrow keys and press **Enter**.

To read an article first, point to it and click the open icon at the right, or press **⌘ Enter** (**Ctrl Enter** on Windows). If your help center has no live domain yet, articles have no public link, so clicking one opens it instead.

The list shows published articles that aren't internal, with their visibility and language. See [Knowledge base](/welddesk/knowledge-base).

---

## Add an internal note

Notes are for your team only. The customer never sees them.

1. Click **Internal note** (the note icon) in the reply box. The box turns yellow.
2. Type your note and click **Add note**.
3. Click **Internal note** again to go back to replying.

{% figure src="/images/help/welddesk-internal-note.png" alt="The reply box of a WeldDesk conversation in internal note mode, turned yellow, with a note for a colleague typed in" caption="In internal note mode the reply box turns yellow, and what you write stays within your team." /%}

---

## Close or reopen a conversation

A conversation is either open or closed.

- To close it, click **Close** in the header.
- To reopen it, filter the list on **Closed**, open the conversation and click **Reopen**.

When the customer writes again on a closed conversation, it opens again by itself. Every assignment, close and reopen is recorded in the conversation.

---

## The Actions menu

Click **Actions** in the header for these. You see the ones your role allows.

| Action | What it does |
| --- | --- |
| **Assign** | Gives the conversation to you or a teammate. See above. |
| **Translate this conversation** | Shows the customer's messages in your language. See below. |
| **Create WeldFlow task** | Opens the WeldFlow task form, filled in from the conversation and assigned to you. You can put the task in a project. |
| **Create WeldCRM task** | Opens the same form for a WeldCRM task on the customer, as if you made it from their page in WeldCRM. If WeldDesk doesn't know the customer, you choose a company or person. |
| **Create article** | Drafts a help article from the customer's question and your team's answers, and opens it in the editor. |
| **Merge into another ticket** | Closes a duplicate and points it to the ticket you pick. See [Tickets and ticket types](/welddesk/tickets). |
| **Mark as major incident** | Groups many customers' tickets under one incident. See [Tickets and ticket types](/welddesk/tickets). |

The task actions show only when your workspace has that app. Tasks you create from a ticket are listed on its **Ticket** tab, and each task links back to the conversation.

---

## Translate a conversation

When a customer writes in another language, WeldDesk can translate the conversation with AI. Translation uses your workspace's AI credits.

1. Open the conversation and click **Actions** → **Translate this conversation**.
2. Each customer message gets a translation below it, marked **Translated from** and the language. The header shows which language the customer writes.
3. Write your reply in your own language, then click **Translate to** and the customer's language in the reply box. The translation replaces your text.
4. Check the translated text and send it.

To switch it off, click **Actions** → **Stop translating**. Translation is also switched off when you reload the page. If your workspace runs out of AI credits, WeldDesk tells you to top up the balance.

---

## The customer panel

When there is room, the customer panel is always shown next to the conversation. On a narrower screen it is hidden: click **Show details** at the end of the header to open it over the conversation, and close it again with the cross.

- When the customer's email matches a person in WeldCRM, the panel shows that person's record. If there is no match and you may add people, WeldDesk adds the person for you.
- A conversation that is a ticket gets a **Ticket** tab first. It shows the conversation's channel, number, state, assignee and waiting time, the ticket fields, linked tickets, problem, service request, tasks and the customer's **Other conversations**.
- When there is no person to show, for example a chat visitor who left no email, the panel shows the conversation details on a **Details** tab instead.

The conversation details include the customer's **Rating** when they rated the conversation in the chat widget.

---

## Next steps

- [Tickets and ticket types](/welddesk/tickets)
- [Teams, routing and assignment](/welddesk/routing-and-assignment)
- [Knowledge base](/welddesk/knowledge-base)
- [WeldDesk overview](/welddesk)
