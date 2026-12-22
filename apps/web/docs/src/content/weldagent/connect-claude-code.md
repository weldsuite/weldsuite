---
title: Connect Claude Code
description: Use Claude Code on your own computer from WeldChat, as an agent of your own that replies under its own name.
---

If you use Claude Code, you can connect it to WeldSuite as your own agent. Mention it in a chat and it does the work on your computer, then replies there as the agent, not as you. {% .lead %}

---

## Before you start

You need:

- Claude Code on your computer, installed and signed in.
- Node.js 20 or later, for the Weld CLI.
- Permission to create agents, which workspace owners and admins have by default.

---

## Connect it

1. Open **WeldAgent** from the app rail and click **Connect Claude Code**. The window shows the commands, each with a copy button.
2. In a terminal, install the Weld CLI:

   ```bash
   npm install -g @weldsuite/cli
   ```

3. Sign in with `weld login`. If you signed in before with an older version, do it again.
4. Go to the folder it should work in, and run:

   ```bash
   weld agent connect
   ```

{% figure src="/images/help/weldagent-connect-claude-code.png" alt="The Connect Claude Code window with three commands to copy: install the Weld CLI, sign in with weld login, and weld agent connect" caption="The window lists the three commands to run on your computer." /%}

The first time, this makes an agent called **Claude Code** that only you can use. Its page under **WeldAgent** shows whether it is connected, and from which computer.

Keep the command running. When you close it, the agent is offline: it tells you so, and starts on your message once you connect again.

---

## Give it work

Mention the agent in a WeldChat chat, or in the chat of a task, and write what you want. After it has replied you can keep writing without mentioning it, as long as nobody else is mentioned.

Every chat has its own session, so it remembers what you discussed there. In a Git repository, every chat also gets its own copy of the code (a worktree) and its own branch, so chats don't get in each other's way.

Write **stop** to interrupt it.

---

## Approve what it does

When Claude Code needs permission, for example to run a command, the agent asks in the chat and shows the exact command. Click **Approve** or **Reject**, or answer `approve` or `reject`.

{% callout title="Your own settings still count" %}
What your Claude Code settings on your computer allow without asking is not asked in the chat either.
{% /callout %}

---

## Who can use it

Only you. The agent runs on your computer, so it turns down everyone else, admins included. It also turns down messages sent with your account through the API or a connected AI assistant: you have to write them in WeldSuite yourself.

Everyone in a chat can read what the agent writes there, including the commands it asks about. Choose the chat with that in mind.

It uses your own Claude subscription or API key, not your workspace's AI credits.

---

## Next steps

- [Create an agent](/weldagent/create-an-agent)
- [Access and team](/weldagent/access-and-team)
- [Chat with WeldAgent](/weldagent/chat-with-weldagent)
