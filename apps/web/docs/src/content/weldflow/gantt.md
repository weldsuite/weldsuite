---
title: Gantt, dependencies and phases
description: Plan a project on a timeline with milestones, sign off a baseline, link tasks to find the critical path, and run phases with stage gates.
---

The **Gantt** tab shows a project's tasks and milestones on a timeline. It also holds the plan you agreed on, the links between tasks and the phases of the project. {% .lead %}

The tab has three parts, switched with the buttons at the top: **Baseline**, **Dependencies** and **Phases and gates**.

---

## Plan on the timeline

**Baseline** opens the timeline: tasks on the left, bars on the right.

- Choose **Day**, **Week**, **Month** or **Quarter**, and click **Today** to jump back to today.
- Drag a bar to move a task, or drag its ends to change the start and due date.
- Click **Add Task** to add a task.
- Filter on **Status**, **Assignee** or **Priority**, or type in **Search tasks...**.

Right-click a task bar for **View task**, **Rename**, **Copy link**, **Add subtask**, **Add Milestone** (a milestone on that task's date) and **Remove from roadmap**, which deletes the task. Click a milestone to mark it as completed, rename it, change its date or remove it.

Only tasks with dates show as bars.

---

## Sign off the baseline

A baseline is the plan everyone agreed on: dates, scope and budget, frozen at one moment. With a baseline you can see how far the project has drifted.

1. Plan the tasks, milestones and deliverables.
2. On **Baseline**, click **Sign off baseline v1**. The project manager does this once.

From then on, the timeline shows each item's agreed dates next to its current ones, and four figures at the top: **Go-live**, **Budget**, **Items slipped** and **Pending changes**. Use **Compare with** to compare the plan with another baseline version.

The baseline can't be edited. A new version only comes from an approved change request. See [Governance](/weldflow/governance).

---

## Link tasks and find the critical path

**Dependencies** shows the tasks with the links between them.

### Add a dependency

1. Click **Add dependency**.
2. Choose the task that comes first under **Waits for (predecessor)**, and the task that waits under **Task that waits (successor)**.
3. Pick the **Type** and, if you need one, a **Lag in working days**. A negative lag lets the second task start early.
4. Click **Add dependency**.

| Type | Means |
| --- | --- |
| **FS** Finish to start | The second task starts when the first one finishes. The most common type. |
| **SS** Start to start | The second task starts when the first one starts |
| **FF** Finish to finish | The second task finishes when the first one finishes |
| **SF** Start to finish | The second task finishes when the first one starts |

You can also click a task and use **Link another task** in the panel on the right. The panel shows what the task **Waits for** and what it **Blocks**.

### Read the schedule

The figures at the top tell you:

| Figure | What it shows |
| --- | --- |
| **Critical path** | The chain of tasks that sets the finish date. Any delay on it delays the project. |
| **Float to go-live** | How many working days the finish can slip before it passes go-live |
| **Conflicts** | Tasks that start before what they wait for allows |
| **Tasks without links** | Tasks that aren't part of the schedule yet |

Turn on **Show critical path** to highlight it, or set **Show** to **Critical path only**.

### See what a move does

Before you move a task, select it and use **What if it moves?**: enter a **New start date** and click **Preview**. WeldFlow shows which tasks and deliverables move along, and what happens to the float to go-live. Then click **Apply move**, or **Move this task only**.

With **Auto-schedule dependents** on, saving a move also moves every task that waits for it.

{% callout title="Go-live is protected" %}
If a move would push the finish past go-live, WeldFlow tells you. Only an approved change request moves go-live.
{% /callout %}

---

## Phases and stage gates

**Phases and gates** splits the project into phases, such as Initiation, Design, Build and Go-live. Each phase ends in a gate: a check that has to pass before the next phase starts.

### Set up the phases

1. Click **Edit phases**.
2. Click **Add phase** and give it a **Name**, a **Planned start** and a **Planned end**.
3. Under **Gate criteria**, click **Add criterion** and choose what has to be true:
   - **All tasks of a deliverable done**
   - **Deliverable accepted**
   - **No open risk at or above a band**
   - **Decision decided**
   - **No change request waiting for approval**
   - **Spend to date within baseline**
   - **Manual criterion**: anything you describe yourself
4. Click **Save**.

Most criteria are checked automatically. A manual criterion is ticked with **Mark as met**. A phase that has passed is locked.

### Pass a gate

The page shows the current phase and its next gate, with how many criteria are met.

1. When the criteria are met, click **Request gate approval**. Only project managers can do this.
2. The approvers (the **Sponsor**, and the **Change board** if the project has one) get the request in [My reviews](/weldflow/approvals). Everyone listed has to approve.
3. Once they approve, the gate is passed and the next phase starts.

If a criterion can't be met but the gate should go ahead anyway, click **Waive** and say why. Your note is kept with the approval.

In a Hybrid project, this page also shows the sprints inside each phase.

---

## Next steps

- [Sprints, backlog and epics](/weldflow/agile)
- [Goals, scope and business value](/weldflow/scope-and-goals)
- [Governance](/weldflow/governance)
