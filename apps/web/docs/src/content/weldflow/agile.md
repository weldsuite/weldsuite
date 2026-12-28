---
title: Sprints, backlog and epics
description: Run a Scrum, Kanban or Hybrid project in WeldFlow with a backlog, item types, story points, sprints, sprint reports, retrospectives, epics and releases.
---

Pick an agile delivery approach for a project, and WeldFlow adds a backlog, item types and story points, and for Scrum and Hybrid, sprints with reports and retros. {% .lead %}

---

## Choose the delivery approach

Every project has a delivery approach. It only sets defaults: what the **Tasks** tab opens on, what the **Pipeline** shows and which item types you can pick. Your tasks stay as they are.

| Approach | For |
| --- | --- |
| **Task list** | Tasks with stages, dates and assignees. The default. |
| **Predictive** | Planning up front: phases with gates, a baseline and a Gantt chart |
| **Scrum** | Work in sprints from an ordered backlog, with reviews and retros |
| **Kanban** | A continuous flow with WIP limits on the board, no sprints |
| **Hybrid** | Phases and gates for the plan, sprints for the build |

To change it:

1. Open the project and go to **Settings → Delivery approach**.
2. Pick the **Approach**. The page lists what changes in the project.
3. Optionally tick **Also show the tabs that fit this approach**. This hides the other tabs for everyone; you can change it later under **Tabs**.
4. Set the **Sprint length** (Scrum and Hybrid), the **WIP limits** per Pipeline column (Kanban) and the **Definition of Done**: what every item has to meet before it counts as done.

Only project managers can change the delivery approach.

---

## Item types

In a Scrum, Kanban or Hybrid project every item has a type:

| Type | What it is |
| --- | --- |
| **Epic** | A large piece of work that holds items. Deleting it never deletes them. |
| **Feature** | Sits between an epic and its items, when the feature level is on |
| **PBI** or **User story** | Something of value for the user, estimated in points |
| **Bug** | Something that doesn't work as it should |
| **Task** | Work that has to be done, without user value of its own |
| **Spike** | Time-boxed research that ends in an answer |
| **Subtask** | A step of one item. It follows its parent into a sprint. |

Under **Settings → Item types** you choose whether you call a story a **PBI** or a **User story**, turn the **Feature level** on or off, and switch types on or off.

In the task panel, an agile item also has a **Type**, **Epic**, **Sprint**, **Release**, **Story points**, **Acceptance criteria** and the project's **Definition of Done**.

---

## Work the backlog

Open the **Tasks** tab. An agile project opens on **Backlog**; switch to **List** for the plain task list.

The backlog is ordered by priority: the top item is the next to pick up. Drag items to reorder them, or into a sprint.

- **Add an item**: type a title at the bottom of the backlog or a sprint and press **Enter**. Start the title with **/epic**, **/bug**, **/task** or **/spike** to set its type.
- **Estimate**: open an item and set its **Story points**. The backlog shows how many items have no estimate yet.
- **Item menu**: **Open**, **Change type**, **Move to sprint**, **Back to the backlog**, **Set epic**, **Set release**, **Turn into an epic** (for work too big for one sprint) and **Delete**.
- **Several at once**: tick the items, then use **Set type**, **Move to sprint**, **Set epic**, **Set release** or **Delete** in the bar that appears.

---

## Plan and run a sprint

Sprints are part of the Scrum and Hybrid approaches.

1. On the backlog, click **New sprint**. The sprint gets the project's sprint length.
2. Open the sprint's menu and choose **Edit goal** to write the **Sprint goal**: what this sprint should achieve.
3. Drag items from the backlog into the sprint. The sprint shows the points planned against the forecast: the average velocity of the last three completed sprints.
4. Click **Start sprint**. Only one sprint runs at a time.
5. Click **Open board** to open the sprint page, or work the sprint on the **Pipeline**.

### Complete a sprint

1. On the Pipeline, with the sprint selected, click **Complete sprint**.
2. Answer **Was the sprint goal met?**
3. Under **Move unfinished items to**, choose **Next sprint**, **Backlog** or **A new sprint**. You can choose per item as well.
4. Click **Complete sprint**.

The sprint's numbers are frozen in its report. Points of unfinished items don't count toward the sprint's velocity.

---

## The sprint page

Open a sprint with **Open board** on the backlog, or **Sprint page** on the Pipeline. It has three views:

- **Board**: the sprint's items by status.
- **Report**: the **Burndown** of story points per day, and the sprint's numbers: **Committed**, **Completed**, **Added after start**, **Removed** and **Carried over**. The numbers are live until the sprint is completed.
- **Retro**: the retrospective. Add cards under **Went well**, **Didn't go well**, **Try next** and **Actions**, and vote on them. **Make it a task** turns a card into a task in the backlog. The cards are kept in the project's lessons learned.

---

## Epics

An epic groups items that belong to one outcome.

1. On the backlog, open the **Epics** menu and click **New epic**, or start an item's title with **/epic**.
2. Add items to it with **Set epic** in an item's menu.
3. Pick an epic in the list to show only its items, or **Items without an epic**.

**Open epic page** shows the epic's progress, a **Burnup** chart of the points done against its scope, its items grouped by sprint, and the risks, issues and milestones linked to it from the RAID log.

---

## Releases

A release groups the items that ship together, with a target date and release notes. An item is in one release at most: its fix version.

1. On the **Tasks** tab, open **Releases** and click **New release**. Give it a name and, if you like, a **Target date** and a **Description**.
2. Put items in it: set **Release** on the item, or use **Set release** in an item's menu on the backlog.
3. On the backlog, open the **Releases** menu to show only the items of one release, or **Items without a release**. **Group by release** shows the releases instead of the sprints; drag an item to another release to move it.

A release's page shows its progress, its items and its notes. If you use WeldMerge, each item lists the merged pull requests that name it in their title or branch, such as **TASK-263**. You only see them when you may see pull requests in WeldMerge.

### Release it

1. Open the release and click **Release**.
2. If items aren't finished, choose what happens to them: **Move to another release**, **Take out of the release** or **Keep in this release**.
3. Check the **Release notes**. WeldFlow drafts them from the finished items: what is new, what was fixed and the other changes. You can edit them now and later.
4. Click **Release**.

**Reopen** makes a release planned again. Deleting a release keeps its items in the project.

---

## Sprint reports

The project's **Analytics** tab has a **Sprints** view:

| Figure | What it shows |
| --- | --- |
| **Average velocity** | Points completed per sprint, last 3 sprints |
| **Last sprint** | Velocity of the latest completed sprint |
| **Commitment reliability** | Completed against committed, last 3 sprints |
| **Carried over** | Items carried to the next sprint, last 3 sprints |

Below them are the burndown of the running sprint, a **Velocity** chart and the **Sprint history** with a frozen summary of every completed sprint.

---

## Flow reports

For Scrum, Kanban and hybrid projects the **Analytics** tab also has a **Flow** view. Pick a period at the top, up to a year.

| Figure | What it shows |
| --- | --- |
| **Typical cycle time** | Half the finished items took at most this long, from in progress to done |
| **85% done within** | A safe answer to "when is it done?" |
| **Finished items** | Items finished in the period |
| **In progress** | Items started and not done at the end of the period |

**Cycle time** has a dot for every finished item; the dots far above the lines are the ones worth talking about. **Cumulative flow** shows how many items were in each stage per day: a band that keeps widening is where work piles up.

Epics, features and subtasks don't count. Both charts are read from the history of each item, so they also cover the time before you opened them.

---

## Next steps

- [Pipeline and workload](/weldflow/pipeline-and-workload)
- [Gantt, dependencies and phases](/weldflow/gantt)
- [Portfolio and reports](/weldflow/portfolio)
