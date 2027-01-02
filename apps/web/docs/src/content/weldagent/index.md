---
title: WeldAgent
description: Ask WeldAgent about your work, and build workspace agents that do jobs for your team on a schedule or when something happens.
---

WeldAgent is the AI in WeldSuite. Ask it about your tasks, contacts and tickets from any page, or build workspace agents: AI teammates with their own instructions, access and routines. {% .lead %}

---

## Two ways to use it

| | What it is | Where |
| --- | --- | --- |
| **The WeldAgent chat** | An assistant that looks things up in your workspace with your own access and answers in text, charts and tables | The **WeldAgent** button in the header, and the box on the Home page |
| **Workspace agents** | Agents you set up for one job, such as triaging tickets or a daily digest. They follow their instructions, use the access you grant them, run routines and react to events. | **WeldAgent** in the app rail |

---

## What workspace agents can do

- **Learn the job in a chat**: describe it in your own words and the agent asks what it needs, then writes its own instructions.
- **Read and change workspace data** you grant it, such as CRM contacts, tickets or tasks.
- **Show you what they made**: a spreadsheet, presentation or whiteboard opens next to the chat.
- **Ask before risky changes**: you approve or reject them in the chat.
- **Run routines** every hour, every day, on weekdays or on your own schedule.
- **React to events**, such as a new ticket or a won deal.
- **Remember** preferences and follow **skills**, step-by-step procedures you or the agent save.
- **Hand work to other agents** and to copies of itself.
- **Answer in WeldChat** when someone mentions it in a channel it was invited to.

---

## The agent you start with

Every workspace has one agent from the start, called **Assistant** (in the language of your workspace). Everyone who can use agents can chat with it, and you can bring it into a WeldChat channel. It looks things up, answers questions, and creates or changes records, spreadsheets and presentations when you ask. It also makes whiteboards and adds to them, but only you can change or remove what is already on one.

It works with the access of the person who is asking, so it never shows or changes more than you could yourself. It has no routines or event triggers, so it only acts when someone writes to it. The workspace owner is its owner and can rename it, change its instructions and access, pause it or delete it. A deleted Assistant doesn't come back.

---

## Where things are

Open **WeldAgent** from the app rail. **All Agents** shows every agent you can use as a card with its status:

| Status | Meaning |
| --- | --- |
| **Setting up…** | The agent has no instructions yet; its setup chat is still running. |
| **Draft** | Set up, but its routines and event triggers don't run yet. You can chat with it. |
| **Active** | Its routines run and it reacts to events. |
| **Paused** | Routines and event triggers are stopped; chat keeps working. |

The sidebar lists your agents under **Agents**. Click one to open your chat with it.

{% figure src="/images/help/weldagent-agents.png" alt="WeldAgent All Agents page with agent cards marked Active, Paused, Draft and Setting up, and the agents listed in the sidebar" caption="All Agents shows each agent as a card with its status; the sidebar lists the same agents." /%}

---

## Who can do what

By default:

- **Owners and admins** create, change and delete agents, and decide what they may access.
- **Members** see the agents shared with them, chat with them and run them.
- **Viewers** can see agents but not chat with them.

Workspace owners and admins can change this per role in [Team and permissions](/settings/team-and-permissions). Each agent also has an owner, who decides who may use it; see [Access and team](/weldagent/access-and-team).

---

## AI provider and credits

On weldsuite.eu, WeldAgent runs on Mistral, in the EU. Every chat message, routine run and event an agent handles uses AI and is charged to your workspace's AI credits. When they run out, WeldAgent says so and can't answer until the workspace has credits again.

Workspace owners and admins manage this in **Settings → AI**:

- **Providers**: Mistral is the default. Other providers, such as Claude, stay off until an admin switches them on and confirms that the data they process leaves the EU. If a provider outside the EU is unavailable, requests fall back to Mistral.
- **Per feature**: let **Assistant** (the WeldAgent chat) or **WeldAgent** (workspace agents) use another provider or model than the default.
- **Usage**: credits and tokens per provider and feature, this month and last month. Calls on the workspace's own API key are counted but not charged.

{% callout title="Not available on weldsuite.eu yet" %}
The **Sandbox** (a private computer that runs scripts) and **Web** (search and browse websites) tools for agents are not offered on weldsuite.eu yet. Agents work with your workspace data.
{% /callout %}

---

## Guides

| Guide | What it covers |
| --- | --- |
| [Chat with WeldAgent](/weldagent/chat-with-weldagent) | The WeldAgent chat, your chat with an agent, approvals |
| [See what an agent made](/weldagent/see-what-an-agent-made) | The spreadsheet, presentation or whiteboard next to the chat, undo, sharing, Ready for you |
| [Create an agent](/weldagent/create-an-agent) | The setup chat, instructions, model, skills and memory |
| [Connect Claude Code](/weldagent/connect-claude-code) | Use Claude Code on your own computer from WeldChat |
| [Access and team](/weldagent/access-and-team) | What an agent may touch, its owner, who can use it, sub-agents |
| [Routines and events](/weldagent/routines) | Schedules, event triggers, activate and pause, run history |

---

## Next steps

- [Chat with WeldAgent](/weldagent/chat-with-weldagent)
- [Create an agent](/weldagent/create-an-agent)
- [Settings](/settings)
