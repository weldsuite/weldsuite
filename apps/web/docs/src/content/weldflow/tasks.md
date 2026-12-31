---
title: Tasks and subtasks
description: Add tasks to a project, fill in their details, break them into subtasks, link dependencies and import tasks from a spreadsheet.
---

Tasks are the work in a project. Each task has a status, a priority, dates, assignees and its own chat, and can hold subtasks and files. {% .lead %}

---

## The task list

Open a project and click the **Tasks** tab. Each row shows the **Task**, its **Status**, **Priority**, **Due** date and **Assignee**.

{% figure src="/images/help/weldflow-project-tasks.png" alt="The Tasks tab of the Website Relaunch project, with tasks grouped by status and assigned to several team members, and the project's other tabs above" caption="The Tasks tab of a project, grouped by status." /%}

- Type in **Search tasks...** to find a task.
- Filter on **Status**, **Priority**, **Label**, **Assignee** or **Due date**.
- Group by **Status**, **Priority**, **Due Date**, **Assignee** or **None**.
- Drag a row to change the order.

In a Scrum, Kanban or Hybrid project the Tasks tab also has a **Backlog** view, which it opens on, and a **Releases** view. See [Sprints, backlog and epics](/weldflow/agile).

---

## Add a task

1. Click **Add Task**.
2. Type the task name and, if you like, a description.
3. Set the **Status**, **Priority**, **Labels**, **Duration**, **Repeat**, **Due date** and **Assignees** you need.
4. Click **Create task**.

To add several tasks in a row, turn on **Create more** first.

---

## Open a task

Click a task to open its panel on the right. Everything you change there saves straight away.

- Click the title or the description to edit it. The description has basic formatting: bold, italics, lists, code and highlights.
- Tick the checkbox in front of the title to mark the task done. Untick it to reopen the task.
- The **Details** tab holds the fields. **History** lists every change: who changed what, and when.

| Field | What it is |
| --- | --- |
| **Number** | The task's number in the project |
| **Status** | Where the task stands. A project admin sets the statuses under **Settings → Statuses**. |
| **Priority** | How urgent the task is |
| **Labels** | Colored tags. Create one from the task, or manage them in the project settings. |
| **Assignees** | One or more people who do the work |
| **Due date** | When it has to be done |
| **Repeat** | Creates the next task when this one is done |
| **Time estimate** | How long you expect the work to take |
| **Scheduled** | The slot in your calendar, when WeldFlow placed the task there. **Auto** means WeldFlow moves it to make room for more urgent work; **Pinned** means it stays put. |
| **Created** | When the task was made |

Click **Task fields** (the gear icon) to choose which fields the panel shows. Custom fields for tasks, set up by a workspace admin under **Settings → Custom fields**, appear here as well.

The **⋮** menu at the top of the panel has **Edit task**, **Copy link**, **Duplicate** and **Delete task**.

---

## Talk about a task

The bottom of the task panel is the task's chat. Type in **Type a message...** to ask a question or post an update, and type **@** to mention someone, so they get a notification. Everyone who can open the task can read along.

---

## Break a task into subtasks

1. Open the task.
2. Under **Subtasks**, click **Add subtask**.
3. Type the subtask title and press **Enter**. Keep typing to add the next one.

{% video src="/videos/help/weldflow-tasks.mp4" poster="/videos/help/weldflow-tasks.jpg" title="How to break a task into subtasks" caption="Click Add Task, name the task and open it, then click Add subtask and type the steps one by one." /%}

Subtasks are full tasks: open one to give it its own assignee, dates and even its own subtasks. In the task list, click the arrow in front of a task to show its subtasks.

{% callout title="Finish the subtasks first" %}
A task can't be marked done while it still has open subtasks. WeldFlow tells you to **Complete the open subtasks first**.
{% /callout %}

---

## Link dependencies

When one task can't start before another is done, link them:

1. Open the task.
2. Under **Dependencies**, add the task under **Blocked by** (this task waits for it) or **Blocking** (it waits for this task).

To plan dependencies on a timeline, with lags and the critical path, use [Gantt, dependencies and phases](/weldflow/gantt).

---

## Attach files

Under **Attachments**, click **Add attachment**, or drop files onto the panel. Click a file to preview or download it. For files that belong to the whole project, use the [Files tab](/weldflow/documents-and-files).

---

## Duplicate, edit or delete tasks

Open the menu at the end of a row in the task list:

- **Edit** opens the task in the task dialog.
- **Duplicate** creates a copy with "(copy)" after the title.
- **Delete** removes the task and its subtasks.

---

## Import tasks from a spreadsheet

Bring a task list from another tool or a spreadsheet into a project:

1. Open the project and go to **Settings → Import**.
2. Click **Import tasks**.
3. Drop a CSV, XLS or XLSX file (up to 50,000 rows), or click **Download template** first to get a file with example rows.
4. Match each column of your file to a task field. Only **Title** is required. Columns you don't need can be skipped.
5. Check the preview and click the import button, for example **Import 120 tasks**. A big file keeps importing in the background when you close the dialog.

Tips for the file:

- Include a header row.
- Statuses and assignees are matched by name or email.
- Separate tags and labels with commas.
- Use dates like 2026-03-31.
- Add a **Key** column to update tasks you imported before instead of adding them again. Only what the file holds changes: a column you leave out, or an empty cell, keeps what the task already has.

---

## Next steps

- [Pipeline and workload](/weldflow/pipeline-and-workload)
- [Gantt, dependencies and phases](/weldflow/gantt)
- [Track time](/weldflow/time-tracking)
