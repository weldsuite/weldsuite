---
title: Goals, scope and business value
description: Set out what a project is for and what it delivers, with goals, a scope statement, deliverables that get signed off, and benefits you measure.
---

Use the **Goals** and **Scope** tabs to agree on what the project is for, what it delivers, and how you will know it paid off. {% .lead %}

---

## Goals

The **Goals** tab is a canvas: the project's mission at the top, with goals and sub-goals below it.

1. Click the mission card and type the project's mission and a short description.
2. Click **Create Goal**. Enter a **Goal Title**, for example "50 new customers", and click **Create Goal** in the dialog.
3. To break a goal down, hover it and click **Add child**. Choose **Create New** for a sub-goal, or **Link Existing Task** to hang a task of the project under the goal, then click **Create Goal** or **Link Task**.

A goal with child goals takes its progress from them. Mark a goal complete when it is reached.

Each goal has a status: **On Track**, **At Risk**, **Off Track**, **Completed** or **Not Started**. Use **Highlight** to pick out the goals with one status, and filter on **Time Period** or **Owner**. Zoom in and out, or click **Fit to view** to see the whole canvas.

### Measure goals with targets

Instead of judging progress yourself, give a goal targets. Click **Targets** on the goal:

- **Link a benefit**: progress follows a benefit from the business value register (see below).
- **Count tasks**: progress is the share of done tasks of one deliverable, with a tag, or of a type.

Progress then comes from the linked benefits and tasks. Nobody types it in.

---

## The scope statement

Open the **Scope** tab and choose **Scope**.

1. Click **Edit scope**.
2. Write the **Scope statement**: what the project delivers.
3. List what is **In scope**, one item per line.
4. Under **Out of scope**, click **Add item** for each thing the project won't do, with a **Reason**.
5. Click **Save**.

The page also shows the **Baseline**: scope, plan and budget share one baseline, set when the plan is signed off on the Gantt tab. Only an approved change request changes it. See [Gantt, dependencies and phases](/weldflow/gantt#sign-off-the-baseline).

---

## Deliverables

Deliverables are what the project hands over, each with acceptance criteria that say when it is done.

### Add a deliverable

1. On **Scope**, click **Propose a deliverable**.
2. Enter the **Deliverable** name, a **Description**, the **Owner**, and the **Planned start** and **Planned end**.
3. Under **Acceptance criteria**, click **Add criterion** for each thing that has to be true.
4. Click **Add deliverable**.

The deliverables table shows each one's owner, how many of its tasks are done, how many criteria are met, linked RAID items and its status: **Not started**, **In progress**, **Accepted** or **Rejected**.

### Get a deliverable signed off

1. Open the deliverable and tick each acceptance criterion that is **Met**. Every criterion has to be met before it can be accepted.
2. Click **Ask for sign-off**.
3. Optionally set a date under **Answer before**.
4. Click **Ask for sign-off**.

The sponsor gets the request in [My reviews](/weldflow/approvals). Once the sponsor approves, the deliverable is accepted. You can also **Accept** or **Reject** a deliverable directly.

An accepted deliverable is locked.

---

## Business value

Open the **Scope** tab and choose **Business value**. This is the benefits register: what the business should gain from the project, how it is measured, and whether it is happening.

### Add a benefit

1. Click **New benefit**.
2. Describe the **Benefit**, for example "Fewer order-status questions to support", and pick its **Owner**.
3. Choose the **Measure**:

| Measure | Read from |
| --- | --- |
| **Tickets per month with a tag** | WeldDesk |
| **Share of repeat orders placed online** | WeldCommerce |
| **Days customers take to pay** | WeldBooks |
| **Supplier cost per year** | WeldBooks |
| **Hours a week on tasks with a tag** | Time tracking |
| **Typed in by hand** | You add the values yourself |

4. Enter the **Starting value**, the **Target** and the **Realise by** date.
5. Click **Add benefit**.

Measures from other apps update every month. For a benefit you type in, select it and click **Add a value** to record a month's figure.

Each benefit has a status: **Planned**, **Measuring**, **At risk**, **Realised** or **Closed**. **Needs attention** lists benefits that are at risk or late.

{% callout title="Benefits outlive the project" %}
Most benefits only start at go-live. After the project closes, each benefit owner gets a monthly check-in until the benefit is realised or closed.
{% /callout %}

---

## Next steps

- [RAID log](/weldflow/raid-log)
- [Governance](/weldflow/governance)
- [Close a project](/weldflow/close-a-project)
