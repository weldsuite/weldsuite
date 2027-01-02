---
name: weldsuite-docs
description: "Read and update WeldSuite's design documentation: design docs, plans and Architecture Decision Records (ADRs), which live in WeldKnow (teamspace \"WeldSuite engineering\") and are reached through the WeldSuite connector. Use before designing or changing how a platform area or weld* module works, when asked why something is built the way it is, when asked to check, write, update or supersede an ADR or design doc, and when a change makes, reverses or confirms an architectural decision."
---

# WeldSuite design docs and ADRs

How WeldSuite is built, and why, lives in **WeldKnow**, WeldSuite's own wiki, in
the teamspace **WeldSuite engineering**:

- **How it works**: a design doc per platform area (Platform) and per `weld*` module (Modules)
- **Decisions**: decision records, numbered per area (`API-003`, `DATA-004`, …), one page per area
- **Plans**: implementation plans, research and working notes
- **Open questions**, **Glossary**, and **How to write here** (the rules for writing, with the templates under it)

These pages were files in the repo `weldsuite/weldsuite-documentation`. Don't
read or write there any more. A code comment or agent file that names
`weldsuite-documentation/<path>` means the page whose last line names that path:
search for the file name.

The main repo is public, so plans, design notes, decisions and any other
internal write-up go to WeldKnow, never into the main repo.

## 1. The tools

They come from the WeldSuite MCP server (`https://mcp.weldsuite.eu/mcp`):
`find_knowledge`, `get_knowledge_page`, `create_knowledge_page` and
`update_knowledge_page`. To browse, start at the page *Start here* and follow its
links; the whole page tree is over 800 lines. When the
connector offers `search_tools`, they are behind it: call the reading ones with
`call_read_tool` and the writing ones with `call_write_tool`.

Without the connector, tell the user and continue only with work that doesn't
depend on the docs. Don't finish an architectural change until its ADR and
design doc have been checked or updated; say what is blocked.

## 2. Read before changing an area

1. `find_knowledge` with the question, or the ADR's number, in that teamspace.
2. Read the area's design doc with `get_knowledge_page` (a long page gives its
   sections; ask for the one you need), then the ADRs it links to.
3. An **Accepted** ADR is a rule the code follows. If the task would break one,
   say so before coding and name the ADR: it needs either a different approach
   or a new ADR that supersedes it. Don't work around it quietly.
4. Most ADRs were recorded retroactively on 2026-10-16. Rationale marked
   *Inferred* is a reconstruction, not a confirmed reason; weigh it that way.
   *Open questions* lists what is still unconfirmed.
5. The docs can lag the code. When they disagree, `main` is what runs; fix
   or flag the docs (section 3).

Cite ADRs by ID when explaining a design (`API-003`, `SEC-001`).

## 3. Update when something changes

Read *How to write here* first; it is short and it is the authority.

| Situation | What to write |
|---|---|
| A change makes a decision that is expensive to reverse, constrains future work, or had a real alternative | New ADR, status **Proposed** |
| A change reverses or replaces an Accepted ADR | New ADR that supersedes it; on the old one edit **only** the status line, to *Superseded by* with a link |
| A change alters how an area works | Edit its design doc in place |
| A change follows, finishes or changes a plan | Update that plan (status, phase, table) |
| The user confirms or corrects *Inferred* rationale | Replace the inferred text, drop the *Inferred* marker, remove the entry from *Open questions* |
| You notice docs and code disagree | Fix the design doc, or add an entry to *Open questions* when you can't tell which is right |

No ADR for what a linter or a code review settles.

Mechanics:

- Read the page right before you change it, and change only the passages that
  change, with `edits` in `update_knowledge_page`. Never send a whole page back
  to change a line. An edit that is refused changed nothing: read the page again.
- A new ADR goes under its area's page with the next free number (numbers are
  never reused), and gets a line in that page's table. Look the number up right
  before you create the page, because other sessions write too. A new area needs
  a row in the table in *How to write here*.
- A new plan goes under its group in *Plans*, with a line in the list there and
  its research as pages under it.
- Link pages as `/weldknow/page/<id>`, and files in this repo with their full
  GitHub URL on `main`. Code paths are relative to this repo's root, in backticks.
- Name secrets and bindings, never their values. No credentials or customer data.
- Ask before deleting a page.

A change is live at once and goes into the page's history, so there is no docs
PR. Write about work that hasn't merged as *Proposed*, and set it to *Accepted*
when the code lands. This repo is public: name the ADR in the code PR
(`Docs: KNOW-008`), and don't paste the page there.
