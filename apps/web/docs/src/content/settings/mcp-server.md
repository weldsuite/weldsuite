---
title: Connect an AI assistant (MCP)
description: Connect Claude, ChatGPT, or another AI assistant to your WeldSuite workspace so it can look things up and make changes for you.
---

Connect an AI assistant to your workspace so it can search your contacts, tickets, projects and more, and make changes when you ask it to. {% .lead %}

WeldSuite has an **MCP server**. MCP (Model Context Protocol) is the standard AI assistants use to talk to other systems. Point a supported assistant at the WeldSuite MCP server, sign in once, and it can work with your workspace data the same way you do in the browser.

{% callout title="Before you start" %}
You need a WeldSuite account that belongs to a workspace, and an AI assistant that supports custom MCP connectors. The assistant gets exactly the access your own role has, nothing more.
{% /callout %}

---

## The server address

Use this address in your AI assistant:

**`https://mcp.weldsuite.eu/mcp`**

There is no key to create and nothing to paste into a config file besides the address. Signing in happens in your browser the first time you connect.

At this address the assistant sees a few WeldSuite tools that find and use the others as it needs them, so the hundreds of tools don't fill up its memory before you ask anything. An assistant that searches tools by itself, such as Claude Code, can use **`https://mcp.weldsuite.eu/mcp/full`** instead, which lists every tool.

---

## Connect your assistant

Every assistant words this slightly differently, but the steps are the same:

1. Open your assistant's **Connectors**, **Integrations** or **MCP servers** settings.
2. Choose to add a **custom connector** (sometimes called a "remote MCP server").
3. Paste `https://mcp.weldsuite.eu/mcp` as the server address. Give it a name such as **WeldSuite**.
4. Save. The assistant sends you to the WeldSuite sign-in page in your browser.
5. Sign in with your normal WeldSuite account.
6. If you belong to more than one workspace, **pick the workspace** you want the assistant to work in, then approve the request.

When the browser tab closes, the assistant lists four WeldSuite tools: one that finds tools, two that use them (one only reads, one makes changes), and one that runs a short script over your data. ChatGPT lists every tool you can use instead. Ask it something simple, such as "how many open tickets do we have?", to check that it works.

{% callout title="Pick the right workspace" %}
A connection works in one workspace. If you belong to more than one and the assistant only offers a tool that lists your workspaces, or you picked the wrong one, remove the connector and add it again. You can also connect straight to one workspace with its own address, `https://mcp.weldsuite.eu/mcp/w/` followed by the workspace identifier (and `/full` for every tool). The workspace list tool shows each address.
{% /callout %}

---

## What the assistant can do

The server offers over 300 tools covering most of the platform:

| Area | Examples of what you can ask for |
| --- | --- |
| **WeldCRM** | Contacts, customers, leads, opportunities, pipelines, activities, quotes |
| **WeldDesk** | Tickets, conversations and their messages, help articles |
| **WeldFlow** | Projects, tasks, comments, tags, sprints, milestones, goals, project files and messages |
| **WeldBooks** | Reports, open invoices and bills, bank lines and payment questions, VAT returns, draft invoices. It never pays a bill or files a return. |
| **WeldMail** | Mail accounts, threads, drafts, labels and folders |
| **WeldChat** | Channels, messages, members, drafts, bookmarks |
| **WeldCalendar** | Calendars and events |
| **WeldDrive** | Files and folders |
| **WeldKnow** | Find, read, write and change pages. See [Use WeldKnow as Claude's brain](/weldknow/claude) |
| **WeldHost** | Domains, DNS zones and DNS records |
| **WeldSocial** | Social accounts, posts, campaigns, approvals, analytics |
| **WeldSlides**, **WeldBoard** | Presentations and whiteboards |
| **WeldBound**, **WeldReach** | Email campaigns and outreach campaigns |
| **WeldMerge**, **WeldPanel** | Security scans and findings, analytics dashboards and reports |
| **Workspace** | Members, settings, webhooks, workflows, time entries |

Apps built for your workspace with **WeldApps** can publish their own tools too. They appear alongside the built-in ones.

For questions that need many lookups, such as "how many open tickets does each agent have?", the assistant can write a short script that looks everything up and returns only the answer. Scripts can only read: the assistant makes changes one at a time, with the tool that makes changes, so you can approve them.

---

## Example things to ask

- "Which leads haven't been contacted in the last 30 days?"
- "Summarise the open tickets for Acme Industries."
- "Create a task in the Website Redesign project to review the new pricing page, due Friday."
- "Add a note to the Acme opportunity that they asked for a revised quote."
- "What's on the team calendar next week?"

---

## Permissions and safety

- **Your role decides everything.** The assistant is offered only the tools your workspace role can use, and every call is checked again when it runs. If you can't delete leads in WeldSuite, neither can your assistant.
- **Deleting needs an explicit delete permission.** Being able to create or edit records doesn't let the assistant remove them.
- **Changes are recorded** exactly like changes you make in the browser. They show up in the [activity log](/settings/activity-log) and trigger the same automations and notifications.
- **Ask for confirmation.** The assistant is told to confirm before creating, changing or deleting anything you did not explicitly ask for. Read what it proposes before you agree.
- **Leaving ends the connection.** If you are removed from the workspace, the assistant loses access to it.
- **Disconnect any time** from your assistant's connector settings. Removing the connector revokes its access.

See [Team and permissions](/settings/team-and-permissions) for how roles are assigned.

---

## Usage limits

Requests are limited per workspace, per minute, so one busy assistant can't slow down the rest of your team. The limit depends on your plan. If you hit it, the assistant reports a rate-limit message and how long to wait, usually less than a minute.

---

## Troubleshooting

| What you see | What to do |
| --- | --- |
| Sign-in loop, or "Missing bearer token" | The connector never finished signing in. Remove it and add it again, and complete the browser sign-in. |
| The assistant only offers a tool that lists your workspaces | The connection doesn't say which workspace to use. Connect again and pick a workspace, or connect with the workspace's own address. |
| "You are not a member of this workspace" | Your account was removed from that workspace. Ask an admin to invite you again, or connect to a workspace you belong to. |
| "You are not a member of any workspace yet" | Create or join a workspace in WeldSuite first. See [Get started](/getting-started). |
| "Your workspace role … grants no permissions" | Your role has no access assigned. An owner or admin can fix this under [Team and permissions](/settings/team-and-permissions). |
| "Rate limit exceeded" | Wait the number of seconds shown, then continue. |
| The assistant can't find a tool it used before | Tools follow your permissions. If your role changed, reconnect so the assistant sees the current list. |
| The assistant shows only four WeldSuite tools | That is how `https://mcp.weldsuite.eu/mcp` works: the assistant finds the other tools as it needs them. To see every tool, connect to `https://mcp.weldsuite.eu/mcp/full`. |

---

## Not the same thing

Under **Settings** → **Integrations** → **MCP servers** you can connect other companies' MCP servers to WeldSuite, so WeldAgent can use them. That is the opposite direction from this guide, which is about letting an outside assistant reach your WeldSuite data.

---

## Next steps

- [Team and permissions](/settings/team-and-permissions)
- [AI and services outside the EU](/settings/ai)
- [Settings overview](/settings)
