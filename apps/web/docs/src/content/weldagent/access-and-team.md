---
title: Access and team
description: Decide what a workspace agent may read and change, who owns it, who can use it, and which agents it may hand work to.
---

An agent only touches the data you grant it, never more than the person working with it may touch, and risky changes wait for a person to approve them. {% .lead %}

---

## What an agent may access

Open the agent's settings and go to **Access**. Under **Workspace data** you choose what the agent may read and change.

1. Type in **Search objects…** to find an object, such as contacts, tickets or tasks, or scroll through the groups.
2. Click the actions the agent may take on each object: **View**, **Create**, **Edit**, **Delete**, **Manage** or **Use**. Some objects also have **All records**, which lets the agent work with records other people own, not only its own.
3. Each group says how many permissions are granted. **Allow viewing** grants **View** on everything in the group; **Clear** takes all of the group's grants away.
4. Click **Save changes**.

The line under the list says how many WeldSuite tools the grants unlock. Objects under **Not used by agent tools yet** can be granted, but no agent tool works with them today.

The setup chat grants what the job needs when it saves; check it here afterwards and take away what the agent doesn't need.

### Three safety rules

- **You can't grant more than you have.** A grant you don't hold yourself is skipped.
- **The person chatting sets the limit.** When someone chats with the agent, it can only do what both the agent and that person may do.
- **Risky actions wait for approval.** Creating a contact, a ticket, a task or a spreadsheet, writing in a spreadsheet, and messaging other agents first ask for approval in the chat. See [Chat with WeldAgent](/weldagent/chat-with-weldagent).

{% callout title="Not available on weldsuite.eu yet" %}
The **Tools** section with **Sandbox** and **Web** is not shown on weldsuite.eu. Agents can't run scripts or browse websites there yet.
{% /callout %}

---

## The owner

Go to **Team** in the agent's settings. The **Owner** is the person responsible for the agent, like its manager. The owner:

- decides who can use the agent and can change it,
- gets its approval requests, also those from routines and events.

The person who creates an agent becomes its owner. Only the owner or a workspace admin can change anything on the **Team** tab.

---

## Who can use the agent

Under **Who can use this agent**, choose:

| Option | Who sees and uses the agent |
| --- | --- |
| **Only the owner** | Nobody else |
| **Chosen people** | The owner and the people you pick under **Pick people** |
| **Everyone in the workspace** | Every member whose role may use AI agents |

Everyone with access has their own ongoing chat with the agent. Chats are private: the owner can't read other people's chats either.

---

## Sub-agents

An agent can hand parts of a job to other agents, like a lead asking teammates for help.

- **Sub-agents**: pick the agents this one may ask for help. Their work shows in the chat as a step you can open.
- **Copies of itself**: lets the agent split a big job and work on the parts at the same time.

A sub-agent never does more than the person chatting may do, and it doesn't hand work on to other agents itself.

---

## Next steps

- [Routines and events](/weldagent/routines)
- [Create an agent](/weldagent/create-an-agent)
- [Team and permissions](/settings/team-and-permissions)
