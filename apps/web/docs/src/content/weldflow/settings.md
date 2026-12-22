---
title: WeldFlow settings
description: Set up a project's details, statuses, labels and tabs, choose whether WeldFlow tasks go into your calendar, and turn on the daily task digest.
---

Each project has its own settings, on the project's **Settings** tab. Your personal WeldFlow setting is in **Settings → Apps → WeldFlow**. {% .lead %}

---

## Project settings

Open the project and click the **Settings** tab. Project owners and admins can change the settings; others can only look.

| Section | What you set there |
| --- | --- |
| **General** | Name, description, status, priority, due date, color and icon, custom fields |
| **Members** | Who is on the project, and their role. See [Create a project](/weldflow/create-project#add-members). |
| **Tabs** | Which tabs the project shows, and to whom |
| **Delivery approach** | Task list, Predictive, Scrum, Kanban or Hybrid. See [Sprints, backlog and epics](/weldflow/agile). |
| **Item types** | The item types of an agile project |
| **Labels** | The project's labels |
| **Statuses** | The task statuses, which are also the Pipeline columns |
| **Import** | Import tasks from a CSV or Excel file. See [Tasks and subtasks](/weldflow/tasks#import-tasks-from-a-spreadsheet). |

The **GitHub** section links a GitHub project to sync its issues; this sync isn't available on weldsuite.eu.

---

## General

- **Name** and **Description**: what the project is about.
- **Status**: **Planning**, **Active**, **On Hold**, **Completed** or **Cancelled**.
- **Priority**: **Low**, **Medium**, **High** or **Critical**.
- **Due date**: when the project should be done.
- **Appearance**: the color and icon in the sidebar.
- **Custom fields**: the project fields your workspace added under **Settings → Custom Fields**.
- **Budget**: the budget amount, currency and budgeted hours, saved with **Save budget**. See [Project finance](/weldflow/finance#set-the-budget).

Changes are saved automatically. At the bottom, **Delete this project** removes the project. See [Create a project](/weldflow/create-project#delete-a-project).

---

## Statuses

Statuses are the steps a task goes through, such as To do, In progress and Done. They are also the columns of the [Pipeline](/weldflow/pipeline-and-workload).

1. Click **Add Status**.
2. Enter a **Name**, for example "Waiting for client".
3. Under **Counts as**, choose what the status means: **Backlog**, **Not started**, **In progress**, **In review**, **Done** or **Cancelled**. This tells WeldFlow, for example, when a task counts as done.
4. Click **Create status**.

Open a status's menu to **Edit** it, **Move up** or **Move down**, or **Delete** it. When you delete a status, choose under **Move tasks to** where its tasks go.

---

## Labels

Labels are colored tags you put on tasks, like "Bug", "Urgent" or "Marketing". Each project has its own.

1. Click **Add Label**.
2. Enter a **Name** and pick a color.
3. Click **Create label**.

The **Usage** column shows how many tasks have the label. Open a label's menu to **Edit** or **Delete** it. Deleting a label removes it from all tasks.

You can also create a label straight from a task.

---

## Tabs

Choose which tabs people see in this project. Hiding a tab tidies the project; it doesn't lock the data behind it. Tasks and files stay reachable through My Tasks and search.

- **Tabs in this project**: a tab that is off is hidden for everyone, admins included. Admins always keep **Settings**.
- **Default per role**: what **Members** and **Viewers** see. Owners, admins, the project manager and workspace admins see every tab that is on.
- **Per person**: click **Choose tabs** to give one member or viewer their own selection. **Use the default of the role** undoes it.

Each person can also reorder and hide tabs for themselves in the tab bar. See [Create a project](/weldflow/create-project#find-your-way-in-a-project).

---

## Your WeldFlow settings

Go to **Settings → Apps → WeldFlow**.

**Schedule tasks in my calendar automatically** places new WeldFlow tasks in a free slot within your working hours in WeldCalendar. Turn it off to keep them out of your calendar unless you give them a start date. Tasks that were already placed automatically are then removed from your calendar.

This setting is yours alone: it doesn't change anything for your colleagues.

---

## Project templates

**Settings → Apps → WeldFlow** also lists the project templates you can use, if your role can manage them. Edit a template's name, description and whether it is shared with the workspace, or delete it. Projects already created from a template don't change. See [Create a project](/weldflow/create-project#create-a-project-from-a-template).

---

## Daily task digest

Workspace admins can send everyone a daily email with their overdue and upcoming tasks. Go to **Settings → Notifications** and scroll to **Daily Task Digest**:

- **Enable Digest** turns it on.
- **Send Time** is the hour it goes out, in the workspace's time zone.
- **Task Types**: include **Project Tasks**, **Personal Tasks** or both.
- **Sections**: include **Overdue**, **Due Today** and **Due This Week**.

---

## Next steps

- [Create a project](/weldflow/create-project)
- [Sprints, backlog and epics](/weldflow/agile)
- [Settings overview](/settings)
