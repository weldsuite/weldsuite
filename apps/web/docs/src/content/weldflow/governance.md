---
title: Governance
description: Publish status reports, keep a decision log, control changes to scope, plan and budget, and manage the project's stakeholders.
---

The **Governance** tab keeps a project under control: regular status reports, a log of decisions, change requests with approval rules, and a register of the people who matter to the project. {% .lead %}

The tab has four parts, switched with the buttons at the top: **Status reports**, **Decisions**, **Change requests** and **Stakeholders**.

---

## Status reports

A status report tells the sponsor and stakeholders how the project is doing. WeldFlow fills in most of it from the project's own data.

### Write a report

1. Open **Governance → Status reports** and click **New**.
2. Check the **Overall status** and the color of each area. WeldFlow works them out from the project data:

| Area | Based on |
| --- | --- |
| **Schedule** | Items behind the signed-off baseline |
| **Budget** | Cost performance and the forecast against the budget |
| **Scope** | Change requests waiting for an answer |
| **Risk** | Open risks scoring above the project's risk appetite |
| **Benefits** | Measured benefits that are behind |

3. If you see it differently, click **Override** on an area, pick the color and give a **Reason**. **Use the computed colour** undoes it.
4. Write the **Summary**: what a sponsor should know in 30 seconds.
5. Add lines under **Done in this period** and **Planned next**. **Top risks**, **Decisions and changes** and the milestones against the baseline are filled in for you.
6. Click **Refresh data** to pick up the latest figures, and **Preview as stakeholder** to see the report as a reader does.
7. Click **Publish**.

Recipients who are project members get a notification in WeldSuite. A published report is frozen: to correct it, click **Write a correction**, which starts a new report. **Discard draft** throws away a draft you no longer need.

### Schedule reports

Under **Schedule and appetite**, set:

- **Cadence**: **Weekly**, **Every two weeks**, **Monthly** or **Only when I create it**, with the **Weekday** and the hour it is due. WeldFlow prepares the next draft and tells the project manager when it is ready.
- **Recipients**: **The sponsor**, **All stakeholders**, or both.
- **Risk appetite (1 to 25)**: open risks scoring above it turn the **Risk** area amber or red.

---

## Decisions

The decision log records what was decided, why, and what follows from it.

### Record a decision

1. Open **Governance → Decisions** and click **New decision**.
2. Write the **Decision**, the **Context** (why it has to be decided) and the **Options considered**.
3. Under **This decision is**, choose:
   - **Already taken**: pick the **Option taken**, who decided and when.
   - **Still to be decided**: choose **Who has to decide** and optionally **Decide before**. They get the decision in [My reviews](/weldflow/approvals).
4. Add the **Consequences**: what follows from the decision.
5. Click **Add decision**.

A decision is **Proposed**, **Decided** or **Superseded**. For a proposed decision, **Record decision** fills in the option taken. When a later decision replaces an earlier one, use **Replace with another decision**: the old one stays readable, marked as replaced.

---

## Change requests

Once the plan has a baseline, scope, plan and budget only change through an approved change request.

### Set the approval rules

A project manager sets who approves changes, under **Approval rules** on **Change requests**:

| Setting | What it does |
| --- | --- |
| **Cost limit** | A change that costs this much or more goes to the change board |
| **Schedule limit (working days)** | A change that delays this much or more goes to the change board |
| **Change board** | Project members who all have to approve changes over a limit |
| **Sponsor** | Approves gates, deliverables, closing and risks scoring 9 or more. Without one, the project manager is the sponsor. |

Below both limits, the project manager approves. Click **Save rules**.

### Request a change

1. Open **Governance → Change requests** and click **New change request**.
2. Give it a **Title** and say why in the **Description**.
3. Fill in the impact: the **Cost change**, the **Hours change** to the budgeted hours, the **Delay (working days)**, a **New go-live** date, milestones to move under **Move a milestone**, and **Deliverables to add**. Use negative numbers for a change that saves money, hours or time.
4. Click **Create change request**. It is saved as a draft.
5. Click **Submit for approval**.

WeldFlow routes the change by its impact and asks the approvers in [My reviews](/weldflow/approvals). The change request shows **What changes once approved**.

When it is approved, WeldFlow applies it: go-live, milestones, budget, budgeted hours and deliverables change, and a new baseline version is created. **Withdraw** takes back a change that hasn't been decided; its approvals are cleared.

A change request is **Draft**, **Assessing**, **Awaiting approval**, **Approved**, **Rejected**, **Implemented** or **Withdrawn**.

---

## Stakeholders

The stakeholder register lists the people who can influence the project or are affected by it.

### Add a stakeholder

1. Open **Governance → Stakeholders** and click **Add stakeholder**.
2. Under **Add from**, choose a **Team member** or a **CRM contact** from WeldCRM.
3. Fill in their **Organisation** and **Role**, and rate their **Influence**, **Interest** and **Attitude** (**Supportive**, **Neutral** or **Resistant**).
4. Choose **How we engage** and add notes.
5. Click **Save**.

### Plan how you keep them on board

- **Power and interest** places everyone on a grid: **Manage closely**, **Keep satisfied**, **Keep informed** or **Monitor**.
- **Communication plan** lists what you send, to whom, how often and through which channel.
- **RACI matrix** sets who is **Responsible**, **Accountable**, **Consulted** and **Informed** for each deliverable and decision, change requests and the go-live decision. Only one person can be accountable per row.

---

## Next steps

- [My reviews](/weldflow/approvals)
- [RAID log](/weldflow/raid-log)
- [Project finance](/weldflow/finance)
