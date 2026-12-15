---
title: Pipeline and workload
description: Move tasks across a board with a column per status, and see who carries how much work on the Workload timeline and the Capacity heatmap.
---

The **Pipeline** shows a project's tasks as cards on a board. **Workload** shows how busy each person is, day by day. {% .lead %}

---

## The Pipeline board

Open a project and click the **Pipeline** tab. Each column is one of the project's statuses, and each card is a task.

- Drag a card to another column to change its status, or up and down to change the order.
- Click a card to open the task.
- Click **Add Task** at the top, or **New Task** at the bottom of a column, to add a task straight into that status.
- Type in **Search tasks...**, or filter on **Stage**, **Priority**, **Assignee** or **Due date**.

The number at the top of a column counts its tasks. Open the column menu to count something else: **Count all**, **Count overdue**, **Count assigned** or **Count unassigned**.

---

## Change the columns

Open a column's menu:

| Option | What it does |
| --- | --- |
| **Edit Stage** | Rename the column. In a Kanban or other agile project, a project manager also sets its **WIP limit** here. |
| **Duplicate Stage** | Adds a copy of the column next to it |
| **Move Left** / **Move Right** | Changes the order of the columns |
| **Delete Stage** | Removes the column. A project always keeps at least one. |

To add a new status, or to set what a status counts as (not started, in progress, done), go to **Settings → Statuses**. See [WeldFlow settings](/weldflow/settings).

{% callout title="WIP limits" %}
A WIP limit is the most items a column should hold. When a column reaches its limit it turns amber, and over it WeldFlow tells you it is over its limit. Nothing is refused: the card still moves.
{% /callout %}

---

## Sprints on the Pipeline

In a Scrum or Hybrid project, use **Show on the Pipeline** to choose what the board shows: **All open work**, the **Active sprint**, or a planned or past sprint.

With a sprint selected, a bar above the board shows the day of the sprint, its goal and how many points are done, with **Sprint page**, **Start sprint** or **Complete sprint**. See [Sprints, backlog and epics](/weldflow/agile).

---

## The Workload timeline

Click **Workload** in the WeldFlow sidebar to see everyone's work across all projects, or open the **Workload** tab of a project to see only that project's members.

Each person has a row with their tasks on a timeline, and a figure that compares the hours planned per day with the hours they have. The colors show where they stand:

| Color | Meaning |
| --- | --- |
| **Overloaded** | More work planned than the person has hours |
| **Near capacity** | 80% to 100% of their hours |
| **Available** | Under 80% |
| **No load** | Nothing planned |

Tasks nobody is assigned to are listed under **Unassigned**.

{% callout title="How the load is worked out" %}
A task's estimated hours are spread over the working days between its start and due date. A task without an estimate counts as 2 hours a day. A task without any date carries no load. A person's working day counts as 8 hours unless a different capacity is set for them.
{% /callout %}

Click a task to open it. Use the view menu to show the timeline by **Day**, **Week**, **Month** or **Quarter**, and filter people by **Role** or by **Workload**: **Overloaded**, **Optimal** (50% to 100% of their hours today) or **Underloaded**.

In a project's **Workload** tab the project's milestones show on the timeline as well. Click one to rename it or change its date.

---

## Capacity

If your role can view the portfolio, the Workload page has a second view: click **Capacity**.

**Booked per week** is a heatmap with a row per person and a column per week. Each cell shows how much of the person's contract hours is booked, from **Nothing booked** to **Over 120%**.

- **Group by** **Person** or **Skill**, and filter on one skill.
- Turn on **Show tentative** to include tentative bookings.
- Click a person to show the projects their hours go to.
- Click the edit button at the end of a person's row to set their **Contract hours per week** and **Skills**. Capacity and suggestions are matched against these.

### Request a person

When a project needs someone with a certain skill:

1. Click **Request a person**.
2. Choose the **Project**, the **Skill**, the **Hours per week** and the period (**From** and **To**).
3. Click **Send request**.

Open requests are listed under **Resource requests**, with people **Suggested by free hours and skill**. A portfolio manager clicks **Assign** to book a person, or **Book tentatively** to hold them for now.

---

## Next steps

- [Gantt, dependencies and phases](/weldflow/gantt)
- [Sprints, backlog and epics](/weldflow/agile)
- [Portfolio and reports](/weldflow/portfolio)
