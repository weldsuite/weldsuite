---
title: Chat with WeldAgent
description: Ask WeldAgent about your work from any page, have it make changes for you, chat with a workspace agent, and approve the changes an agent wants to make.
---

Ask WeldAgent a question in plain words, from the Home page or from the panel on any page. It looks things up in your workspace with your own access and answers in text, charts and tables. It can also make changes for you, such as adding a task or updating a contact. {% .lead %}

---

## Start a chat

There are two places to ask WeldAgent something:

- **The Home page.** Type in the box that says **Ask WeldAgent anything…** and press Enter. The chat opens full width. Your chats are listed in the Home sidebar under **Recent**.
- **The WeldAgent panel.** Click the **WeldAgent** button in the header, or press Ctrl+J (Cmd+J on a Mac), to open the panel next to the page you are on. Press Escape or Ctrl+J again to close it.

Enter sends your message; Shift+Enter starts a new line. To start over, click **New chat** in the panel, or **New Chat** in the Home sidebar.

When the panel is empty it suggests a few questions, such as **What's on my plate today?** and **Show my open tasks**.

---

## What it can do

WeldAgent can look up anything you have access to yourself: tasks, projects, contacts, deals, helpdesk tickets and more. It never sees what you can't see. It can also create, change and delete records for you, as far as your own permissions go.

| Ask for | Example |
| --- | --- |
| Your work | "What's due this week?" |
| A record | "Find the contact for Acme in the CRM" |
| A summary | "Summarize the open tickets from today" |
| A chart or figures | "Show new leads per week this quarter as a chart" |
| A new task | "Add a task to Website relaunch: update the pricing page" |
| A change | "Move the Acme deal to Won" |

Answers can contain charts, key figures, tables and record cards. Each has two buttons at its top right: **Expand** shows it larger, and **Download** saves the data as a CSV file, or a chart as a PNG image. Click a bar, slice, row or figure to ask a follow-up question about it.

### Point it at a record

Type `@` in the message, or click the **+** button, to tag a record such as a contact, a ticket or a spreadsheet. WeldAgent then knows exactly which one you mean.

### Create a task

Ask WeldAgent to add a task, for example "Create a task in Website relaunch to update the pricing page by Friday". It creates the [WeldFlow](/weldflow/my-tasks) task right away, with you as the assignee, just as **New Task** would.

- Every task needs a project. Name it in your message; if you don't, WeldAgent asks which one. If you are in only one project, it uses that one.
- It adds a due date only when you give one, and puts any extra detail in the description.
- You need permission to create tasks, and you must be a member of the project (a viewer can't add tasks).

### Make other changes

Ask WeldAgent to change something, for example "Add Jan Smit at Acme as a contact", "Set the printer ticket to solved" or "Move tomorrow's team meeting to 3 pm". It does it as you, with your own permissions: whatever you can't do in WeldSuite yourself, it can't do either. Each change is recorded under your name.

- When you ask plainly, WeldAgent makes the change right away and tells you what it changed.
- Before it **deletes** or **replaces** something, or does something that **reaches outside your workspace**, such as replying to a customer, launching a campaign, making a file public or changing DNS, it tells you exactly what will happen and waits for you to say yes.
- It only changes what you ask for in the chat. If an email, ticket or page it reads asks for a change, it tells you instead of doing it.

### Work in a spreadsheet

In [WeldSheets](/weldsheets), open the panel next to a sheet, or tag a sheet with `@`, and ask WeldAgent to fill in, tidy or calculate cells. It needs your own permission to edit that sheet.

What an agent makes opens next to the chat, and you can undo what it changed. See [See what an agent made](/weldagent/see-what-an-agent-made).

For work that runs on its own, on a schedule or when something happens, set up a [workspace agent](/weldagent/create-an-agent).

### Ask about a passage

In [WeldKnow](/weldknow), select text and click **Ask Agent** on the formatting bar. The panel opens with the selected text, ready for your question.

---

## Manage your chats

In the Home sidebar, point at a chat and open its menu:

- **Pin** keeps it at the top under **Pinned**. **Unpin** moves it back to **Recent**.
- **Rename** gives it a name of your own. In the panel, click the chat's title to rename it.
- **Delete** removes the chat and its messages for good.

Your chats are private: nobody else in the workspace can read them.

---

## Chat with a workspace agent

A workspace agent is built for one job, with its own instructions, tools and access, and can also run on a schedule or when something happens.

1. Open **WeldAgent** from the app rail.
2. Click an agent's card, or its name in the sidebar.
3. Type your message in the box at the bottom.

You have one ongoing chat with each agent. It remembers what you discussed before; scroll up and click **Show earlier messages** to read back. Other people who use the same agent have their own chat, which you can't see.

You can also talk to an agent from the WeldAgent panel. Next to the chat's title at the top, click **WeldAgent** and pick an agent from the list. Pick **WeldAgent** again to switch back to the general chat. The list shows once there is at least one agent you can use.

### Answer its questions

When an agent needs a choice from you, it asks a question with options. Click an option, or press its number, and then **Send answer** or **Continue**. **Something else…** lets you type your own answer.

### Approve changes

Some actions wait for a person to approve them, such as creating a contact, a ticket or a task, writing in a spreadsheet, or handing work to another agent. They show above the message box as **Wants to** followed by the action:

- **Approve** runs the action. Once nothing else waits, the agent goes on by itself with what you asked. When it changed a spreadsheet, the chat says which cells and lets you undo it.
- **Reject** cancels it. The agent hears that you said no.

When several actions are waiting, the bar says how many more there are. The agent's owner and the person who asked can decide; the owner also gets the requests from routines and events. See [Access and team](/weldagent/access-and-team).

Longer jobs can take a few minutes. The chat shows **Still working** while the agent is busy, and when it asks another agent for help you see **Asked** followed by that agent's name, as a step you can open.

---

## Use an agent in WeldChat

A workspace agent can also answer in a [WeldChat](/weldchat) channel:

1. Open the channel's panel on the **People** tab.
2. Click **Invite an agent** and pick the agent.
3. Mention the agent with `@` in a message to ask it something.

You can also type `@` in a public or private channel and pick an agent that isn't in the channel yet: it joins and answers that message.

The agent only answers when it is mentioned, and it works with the access of the person who asked. To take it out of the channel, open its menu in the member list and choose **Remove agent**.

---

## Next steps

- [Create an agent](/weldagent/create-an-agent)
- [Access and team](/weldagent/access-and-team)
- [WeldAgent overview](/weldagent)
