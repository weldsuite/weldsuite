---
title: RAID log
description: Keep track of a project's risks, assumptions, issues and dependencies, score risks, plan the response and follow it up with tasks.
---

The **RAID** tab is the project's log of **R**isks, **A**ssumptions, **I**ssues and **D**ependencies: what could go wrong, what you take for granted, what is going wrong and what you need from others. {% .lead %}

Each of the four has its own list, switched with the buttons at the top. Every item gets a code, such as RSK-3 for a risk or ISS-2 for an issue, and can be searched and filtered on **Status**, **Owner** and, for risks, **Category**. Closed items are hidden until you click **Show closed**.

---

## Risks

### Add a risk

1. Open the project, click the **RAID** tab and choose **Risks**.
2. Click **New risk**.
3. Fill in the **Title** (what could go wrong) and what could happen.
4. Pick a **Category**, an **Owner**, the **Probability** and the **Impact**.
5. Optionally fill in the **Early warning** (what tells you it is about to happen), the **Delay if it happens (days)**, the **Cost if it happens** and the milestone it threatens.
6. Choose the **Response**:
   - **Avoid**: change the plan so it can't happen.
   - **Mitigate**: lower the chance or the damage.
   - **Transfer**: hand it to a supplier or insurer.
   - **Accept**: watch it, no action now.
7. Optionally set where you expect the risk to be **After mitigation**, and tick **Also create a mitigation task, assigned to the owner**.
8. Click **Create risk**.

### How risks are scored

The score is the probability times the impact, each rated from 1 (**Rare**, **Negligible**) to 5 (**Almost certain**, **Severe**). The score puts the risk in a band:

| Band | What WeldFlow expects |
| --- | --- |
| **Critical** | Escalated to the project manager. Needs a response plan, mitigation tasks and a weekly review. |
| **High** | Needs a response plan and at least one mitigation task. Reviewed every 2 weeks. |
| **Medium** | Reviewed monthly. A mitigation task is optional. |
| **Low** | Kept on the register and reviewed each quarter. |

The **Risk matrix** shows how many risks sit in each cell. Click a cell to filter the register. Switch **Score shown** between **Current** and **After mitigation**.

The tiles at the top count **Open risks**, **Critical** and **High** risks, **Reviews overdue** and **Mitigation tasks done**.

### Follow a risk up

Click a risk to open its details.

- **Reassess** rates the risk again as it stands today, with a note on what changed. The score history shows whether it is **Rising**, **Falling** or **Stable**.
- Under **Mitigation tasks**, use **Create mitigation task** or **Link existing task**. The risk shows how many of its tasks are done.
- **Link a milestone** shows which milestone the risk threatens.

### Accept a big risk

A risk with a score of 9 or more that you want to accept without mitigation needs the sponsor's agreement. Click **Ask the sponsor to accept**, add a reason and click **Send to the sponsor**. The sponsor answers in [My reviews](/weldflow/approvals).

### Risk categories

Click **Categories** to change the list of risk categories. The list is shared by every project in the workspace. Turn off built-in categories you don't use, or add your own.

---

## Assumptions

An assumption is something the plan takes as true. Give each one a **Validate by** date, so you check it in time.

1. Choose **Assumptions** and click **New assumption**.
2. Describe it, set your **Confidence** (**Low**, **Medium** or **High**) and what happens **If this proves wrong**.
3. Click **Create assumption**.

When you have checked it, set its status to **Validated**. If it proves wrong, open it and choose **Convert to risk**: the assumption is marked **Proved wrong** and a new risk is created, with the link kept.

---

## Issues

An issue is a problem that is happening now.

1. Choose **Issues** and click **New issue**.
2. Describe what is going wrong, set the **Severity** and a **Resolve by** date.
3. Click **Create issue**.

Add the work that fixes it as ordinary tasks with **Create resolution task**. A **Critical** issue is escalated to the project manager.

When a risk actually happens, open it and choose **Convert to issue**. The risk is marked **Occurred** and the new issue links back to it.

---

## Dependencies

Dependencies record what this project needs from others, and what others need from it.

1. Choose **Dependencies** and click **New dependency**.
2. Pick the **Direction**: **We need** or **They need**.
3. Choose the **Other party**: another **WeldFlow project**, a **Supplier**, a **Team** or a **Customer**, and name it.
4. Set the **Needed by** date, so a late delivery shows up in time.
5. Click **Create dependency**.

Set a dependency to **At risk** when the delivery looks late, and to **Delivered** when it arrives.

{% callout title="Task dependencies" %}
For one task that waits for another task, use **Dependencies** on the task or the Gantt tab instead. See [Gantt, dependencies and phases](/weldflow/gantt).
{% /callout %}

---

## Next steps

- [Governance](/weldflow/governance)
- [Goals, scope and business value](/weldflow/scope-and-goals)
- [My reviews](/weldflow/approvals)
