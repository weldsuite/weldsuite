---
title: Use WeldKnow as Claude's brain
description: Let Claude look things up in WeldKnow, keep the pages right while it works, and move the documentation you already have. With a prompt that sets it up.
---

Give Claude one place to look up how your business or project works, and to write down what changes. {% .lead %}

Claude reads and writes your pages through the WeldSuite connector, with your own access. It finds the pages about a question, reads them, and changes only the passage that changed. Tables, code and links stay as they are.

{% callout title="Before you start" %}
[Connect Claude to WeldSuite](/settings/mcp-server) first. You need to be able to write in the teamspace Claude will use.
{% /callout %}

---

## Set it up with one prompt

Copy this prompt into Claude, in the project or the code folder it is for. Claude looks at the documentation you have, proposes where it goes, and moves it after your yes.

```text
Make WeldKnow the brain of this project: the one place where you look up how things work and why, and where you write down what changes. WeldKnow is the wiki in WeldSuite, and you reach it through the WeldSuite connector. Do all of this yourself, and ask me only what is marked "ask me".

1. Check the connection.
   - Find the WeldSuite tools find_knowledge, get_knowledge_page, create_knowledge_page and update_knowledge_page. If the connector offers search_tools, they are behind it: use call_read_tool and call_write_tool.
   - If there is no WeldSuite connector, tell me to add https://mcp.weldsuite.eu/mcp as a custom connector and stop.

2. Look at what there is.
   - List the teamspaces and their page tree.
   - Find the documentation of this project: README files, docs folders, decision records, plans, a separate documentation repository, and the instructions you get (CLAUDE.md, AGENTS.md, skills).
   - Leave out what belongs with the code (how to run or build it, licences, generated files) and anything with passwords, keys or customer data.

3. Propose the setup, and ask me once: the teamspace (a new one, named after the project, unless one fits), the top pages, how many pages move, and what you leave out. Use these top pages where they fit: Start here, How it works, Decisions, Plans, Open questions, Glossary. Group long lists, at most about 40 pages under one page.

4. Move the documentation after my yes.
   - Up to about 30 pages: make them with create_knowledge_page, the page above first, with the full text as Markdown. Don't shorten or rewrite anything.
   - More: make one .zip of Markdown files for me to drop in WeldKnow under "Bring in pages", and tell me which teamspace to choose. Each file starts with "# Title". The pages under Decisions.md go in a folder Decisions/ next to it. Keep links between files relative and right for their new place: WeldKnow turns them into links between pages.
   - Link one page to another as /weldknow/page/<its id>.
   - Check it: count the pages against the files, and read a few back, with a table, code and a link among them. Tell me what is missing.

5. Write down how you work from now on. Put this in the project's standing instructions (CLAUDE.md, AGENTS.md or the project instructions), with the teamspace filled in, and take out what points at the old place:

   ## WeldKnow is the brain of this project
   How things work, why, and what we plan is in WeldKnow, teamspace "<name>", through the WeldSuite connector.
   - Before you design, change or explain something: find_knowledge with the question, then get_knowledge_page. Name the page you used.
   - A decision marked Accepted is a rule. If the work goes against one, say so first.
   - When something changes, change its page in the same piece of work, with edits in update_knowledge_page. Read the page first, and change only what changed.
   - A decision that is hard to undo gets its own page under Decisions: the context, the decision, the alternatives and the consequences.
   - When a page and the code disagree, the code is what runs: correct the page, or add it to Open questions.
   - Never write passwords, keys or customer data in a page.
   - Ask before you delete a page or a teamspace.

6. Phase out the old place. Put a line in the old documentation that says it moved to WeldKnow and where. Don't delete or archive it: ask me, once I have used WeldKnow for a while.

7. Tell me in a few lines: where it is, how many pages moved, what you left out, and what I still have to do.
```

---

## What changes after that

- Claude looks in WeldKnow before it designs, changes or explains something, and names the page it used.
- When something changes, Claude changes the page too. You see who changed a page, and what was there before, in the page's version history.
- Your colleagues, WeldAgent and [Ask your pages](/weldknow/today) use the same pages.

---

## Keep it right

- Pages in an open teamspace can be read by everyone in the workspace. Use a closed or private one for what not everyone may read.
- Lock a page that should only change by hand. Claude can't change its text while it is locked.
- Don't put passwords or keys in a page. They belong in [WeldPass](/weldpass).

---

## Next steps

- [Bring in pages](/weldknow/today#bring-in-pages) from Word, Notion, Confluence or Markdown files
- [Teamspaces and members](/weldknow/teamspaces)
- [Connect an AI assistant](/settings/mcp-server)
