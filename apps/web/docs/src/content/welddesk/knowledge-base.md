---
title: Knowledge base
description: Write help articles in several languages, find them while you reply, post announcements, and keep saved replies for common answers.
---

The knowledge base holds your help articles. Agents find them from the inbox, and the chat widget suggests them to visitors before they send a question. {% .lead %}

Open **WeldDesk** and look under **Knowledge** in the sidebar: **Articles**, **Saved replies** and **Announcements**.

{% callout title="Help center site" %}
WeldSuite EU doesn't host a public help center site yet. Articles still work in the inbox and in the chat widget, but they have no public link to share.
{% /callout %}

---

## Write an article

1. Click **Articles** in the sidebar.
2. Click **New Article**.
3. Enter a **Title** and, if you like, pick a **Collection** (a folder). Click **Create Article**.
4. Write the article. Type `/` for commands such as headings and lists.
5. Click **Save**, or press **Ctrl** + **S**.

Set the article up in the **Article Settings** panel next to the text:

| Setting | What it does |
| --- | --- |
| **Status** | **Draft**, **In Review**, **Published**, **Outdated** or **Archived**. Only published articles are shown to agents and visitors. |
| **Visibility** | Who may read it. See below. |
| **Language** | The language the article is written in. |
| **Language versions** | Translations of the article. See below. |
| **Folder** | Where the article is filed. |
| **Tags** | Words to group and find articles. Type a tag and press **Enter**. |

### Who can read an article

| Visibility | Readers |
| --- | --- |
| **Public** | Everyone. |
| **Signed-in readers** | Readers with a verified email. |
| **Groups** | People at the companies you pick under **Companies**. |
| **Internal** | Your team only. |

Internal articles are for your team to read in WeldDesk. They aren't suggested to visitors.

### Add a language version

1. Save the article first.
2. Under **Language versions**, click **Add language** and pick the language.
3. Write the translated version and save it.

Readers see the version in their language, and the original otherwise.

---

## Organise articles

The **Articles** list shows each article's **Title**, **Visibility**, **Category**, **Views**, **Helpful** votes, when it was **Updated** and its **Status**. Filter it on **Status**, **Visibility** or **Category**.

- Click **New Folder** to add a folder, with an optional **Parent Folder** to nest it.
- Use the menu on a folder to add a subfolder, rename it or delete it. Deleting a folder keeps its articles, unfiled.
- Use the menu on an article to view, edit or delete it.

---

## Turn answers into articles

When you have answered the same question many times, save the answer as an article:

- In a conversation, click **Actions** → **Create article**. WeldDesk drafts an article from the customer's question and your team's answers and opens it in the editor.
- On a problem, click **Create article** to draft one from the problem. See [Problems](/welddesk/problems).

A drafted article starts as a **Draft**. Check it, edit it and publish it.

---

## Find an article while you reply

1. In a conversation, click **Knowledge** in the reply box.
2. Look under **Suggested for this conversation**: articles related to the customer's latest messages. Or search for one.
3. Click an article to add its link to your reply. You can also move through the list with the arrow keys and press **Enter**.

To read an article first, point to it and click the open icon at the right, or press **⌘ Enter** (**Ctrl Enter** on Windows). If your help center has no live domain yet, articles have no public link, so clicking one opens it instead.

Each result shows its visibility and language. Internal articles aren't listed.

---

## Articles in the chat widget

When a visitor starts typing their first message in the chat widget, the widget shows **These articles might help** with matching published articles they may read, in their language when a version exists. Many visitors find the answer there and don't need to send the message.

See [Chat widget](/welddesk/chat-widget) to install the widget.

---

## Post an announcement

Announcements are status banners for your customers, for example about maintenance or an outage. They show at the top of the chat widget's home screen.

1. Click **Announcements** in the sidebar.
2. Click **New announcement**.
3. Under **Message**, enter a **Title** and the **Message**. Links in the message become clickable. Add a **Short version** to show in the widget instead of the full message.
4. Under **Display**, choose the **Type** (**Info**, **Warning**, **Success** or **Incident**) and the **Audience**:
   - **Everyone**
   - **Selected companies**: only people at the **Companies** you pick.
   - **Internal (not shown)**: kept for your team, not shown to customers.
5. Optional: switch on **Pin to the top** to list it first.
6. Under **Schedule**, set **Show from** and **Show until**, or leave them empty to show it from publishing until you archive it.
7. Set the **Status** to **Published** when it is ready to show, and click **Create announcement**. Keep it on **Draft** to finish it later.

Visitors can close an announcement in the widget; it then stays closed in their browser.

---

## Saved replies

Saved replies are answers your team writes once and inserts into any conversation.

1. Click **Saved replies** in the sidebar.
2. Click **Create Reply**.
3. Enter a **Name** and the **Content**. Add details that are filled in for you:

   | Variable | Filled in with |
   | --- | --- |
   | `{{customer.name}}`, `{{customer.firstName}}` | The customer's name or first name |
   | `{{customer.email}}` | The customer's email address |
   | `{{agent.name}}`, `{{agent.firstName}}` | Your name or first name |
   | `{{conversation.number}}`, `{{conversation.id}}` | The conversation's number or ID |

4. Choose the **Scope**. **Personal** replies are only for you; **Team**, **Department** and **Global** replies are shared with your colleagues.
5. Optional: add a **Category** and a **Shortcut**. With the shortcut `refund`, typing `/refund` in the reply box inserts the reply.
6. Click **Create**.

The list shows how often each reply was **Used**. Disable a reply to hide it without deleting it. See [Handle conversations](/welddesk/handle-tickets) for how to insert one.

---

## Next steps

- [Handle conversations](/welddesk/handle-tickets)
- [Chat widget](/welddesk/chat-widget)
- [Problems](/welddesk/problems)
