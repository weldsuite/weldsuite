---
title: Create an agent
description: Set up a workspace agent by describing its job in a chat, then fine-tune its name, model, instructions, skills and memory.
---

You don't fill in a form to create an agent. You describe the job in a chat, the agent asks a few questions, and then it names itself and saves its own setup. {% .lead %}

---

## Before you start

Creating agents needs the agent create permission, which workspace owners and admins have by default. If you don't see **New agent**, ask an admin.

Think about one job per agent, such as "triage new helpdesk tickets" or "send me a task digest every morning". A focused agent is easier to set up, check and trust.

---

## Set up an agent

1. Open **WeldAgent** from the app rail and click **New agent**. When there are no agents yet, click **Create your first agent**.
2. The setup chat asks **What should this agent do?** Describe the job in your own words, or click one of the examples: **Triage new helpdesk tickets**, **Follow up on quiet leads** or **Send me a daily task digest**.
3. Answer the agent's questions. It asks about when to act (on a schedule, when something happens, or only when asked) and what a good result looks like. Click an option, or choose **Something else…** to type your own answer.
4. When it has what it needs, the agent picks a name, writes its instructions, and saves the access the job needs and the events it should react to. Then it goes live.
5. If your first message already asked for a result, such as a spreadsheet with your costs per month, the agent starts on it right away.

{% figure src="/images/help/weldagent-setup-chat.png" alt="A new agent's setup chat: the job described in a message, one answered question and an open question with options and Something else…" caption="The setup chat asks its questions one at a time; pick an option or choose Something else… to type your own answer." /%}

While the setup runs, the agent's card says **Setting up…**. Once it is saved, the card says **Active** and its event triggers start working. For a job on a schedule, ask the agent in the chat to set up the routine, or add it yourself; see [Routines and events](/weldagent/routines).

You can keep chatting with the agent to change anything, for example "also check tickets on Saturdays".

The setup only grants the agent access that you have yourself. Check what it asked for under **Access** in the agent's settings; see [Access and team](/weldagent/access-and-team).

If you click **New agent** while you still have an agent in setup that you haven't written to, WeldAgent opens that one instead of making another.

---

## Change the settings

Open an agent and click its name, or the settings button at the top right. The settings have six tabs:

| Tab | What you set there |
| --- | --- |
| **General** | Name, description, model and instructions |
| **Access** | The workspace data the agent may read and change |
| **Team** | The owner, who can use the agent, and sub-agents |
| **Routines** | Scheduled routines and the events it reacts to |
| **Knowledge** | Skills and memory |
| **Activity** | Recent runs, and **Run now** |

Changes on **General** and **Access** wait until you click **Save changes** at the bottom, or **Discard** to undo them. The other tabs save each change right away.

### General

- **Name** and **Description**: how the agent shows in the list and in WeldChat.
- **Model**: the AI model the agent runs on. **Workspace default** uses the model your admin set for agents. The other options are the models of the providers your workspace has switched on, each marked with where it is processed, in the EU or outside it. Larger models reason better; smaller ones are faster and use fewer credits.
- **Instructions**: what the agent does, when it acts and what a good result looks like. The setup chat writes these for you. Edit them when the agent keeps doing something you don't want.

### Knowledge

**Skills** are step-by-step procedures the agent follows, such as "how we answer a refund request". Click **Add skill**, give it a name and the steps, and click **Save skill**. The agent can also save a skill from a chat when you ask it to. **Remove** takes one away.

**Memory** holds lasting preferences and facts, such as "Always write to customers in Dutch". Type one and click **Remember**, or tell the agent in the chat to remember something. **Forget** removes it.

---

## Activate, pause or delete

At the top right of an agent's page:

- **Activate** lets the agent run its routines and react to events.
- **Pause** stops its routines and event triggers. You can still chat with it.

To delete an agent, open its settings, go to **General** and click **Delete agent** at the bottom. The agent and its scheduled runs are removed for good.

---

## Next steps

- [Access and team](/weldagent/access-and-team)
- [Routines and events](/weldagent/routines)
- [Chat with WeldAgent](/weldagent/chat-with-weldagent)
