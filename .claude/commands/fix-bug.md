---
description: End-to-end: enricher INTERVIEWS you to spec the bug, dispatcher classifies, triage reproduces + roots-causes, specialist implements, DoD checks, task closed.
argument-hint: <task-id> [--skip-enrich]
---

Fix WeldSuite bug `$ARGUMENTS`.

The WeldSuite MCP may be registered as `mcp__weldsuite__*` or under a connector
id such as `mcp__2abe9674-…__*`. Match tools by their suffix: `get_task`, `update_task`. Load them
with `ToolSearch` (`+get_task`, …) if deferred.
Task ids are task numbers like `TASK-734` (the task's `Number` field), not internal `tsk_xxx` ids.

Run the standard agent pipeline:

0. **Enrich, INTERACTIVE INTERVIEW (unless `--skip-enrich` is passed).** Invoke `task-enricher` on the task id. Enricher explores the repo and interviews you with a dynamic set of questions (rounds of 1–4 via `AskUserQuestion`, no hard cap, "I've said enough" escape from round 2). Drafts an "Enriched analysis" block with a decisions-locked-in table, shows for approval, appends via `update_task` on "yes".
   - Skip step only when: (a) `--skip-enrich` is passed, or (b) description already contains `## Enriched analysis` (enricher self-skips).
   - If description contains `## Pending interview` (left by a manual batch pre-work run), enricher uses those queued questions as round 1.
1. Invoke `weldsuite-dispatcher`. Dispatcher reads the now-enriched task, the interview locked in scope, UX, data model, etc., so the dispatcher's job is easier.
2. Invoke `bug-triage`. Triage reproduces, traces to root cause, writes a fix plan. It leans on the enricher's "Existing patterns to mirror" and "Decisions locked in".
3. Invoke the specialist(s) named by the dispatcher. They implement against the triage plan, nothing more, nothing less.
4. Run Definition-of-Done checks (see AGENTS.md):
   - `pnpm lint` in the changed workspace(s); `pnpm rust:lint` and `cargo test -p <crate>` for touched Rust crates
   - `pnpm build` of the touched app(s)
   - Tenant scoping on every query touched
   - Permission check on any route touched
   - i18n keys added to `en`, `nl`, `es` and `fr` (`packages/core/i18n/src/locales/<locale>/`) if UI strings changed
5. Call `update_task` with a comment linking the commit/PR and flip status to done (or `review` if a PR was opened).

Stop and ask before:
- Creating any database migration file
- Putting a module route outside the owning `rust/modules/<module>` crate (owner by path prefix in `rust/catalogs/api-modules.json`), or making one module crate depend on another
- Changing anything in another specialist's domain beyond the scope of the triage plan
