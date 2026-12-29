---
title: Analytics
description: See your headcount, who joined and left, sickness absence and leave, per department, type of employment and leave type.
---

**Analytics** in the WeldHR sidebar shows how your team changes, on one page: how many people work for you, who joined and left, how much sickness there is and how much leave is taken. {% .lead %}

{% figure src="/images/help/weldhr-analytics.png" alt="The WeldHR Analytics page with numbers for headcount, new hires, leavers, sickness absence, sick reports and leave days, charts over time and bars per department, employment type and leave type" caption="Analytics for the last 30 days, compared with the 30 days before." /%}

---

## Open Analytics

Click **Analytics** in the WeldHR sidebar. The page opens on the last 30 days, compared with the 30 days before.

- **Pick a range** with the date button at the top: a preset such as **This month** or **Last quarter**, or a **Custom range**.
- **Compare with previous period** shows how each number changed against the period of the same length just before. Turn it off to see the numbers alone.
- Days follow your workspace's time zone, which the page shows under its title.

The numbers are read when you open the page. **Refresh** reads them again.

---

## What the numbers mean

| Number | What it counts |
| --- | --- |
| **Headcount** | How many employees you have right now, people who are being onboarded, on leave or about to leave included. Terminated employees don't count. It doesn't change with the range. |
| **New hires** | How many employees started in the range, by their start date. |
| **Leavers** | How many employees left in the range, by their end date, up to today. |
| **Sickness absence** | The share of the days people were employed in the range that they were reported sick. Lower is better. |
| **Sick reports** | How many sick reports started in the range. |
| **Leave days** | How many days the approved leave that starts in the range takes, rounded to whole days. |

Sickness absence counts calendar days, weekends included, and whole days: someone who works part-time or goes home sick at noon counts for a full day. It is a signal to follow over time, not the figure your occupational health service or statistics office calculates. An open sick report counts up to today.

Start and end dates come from the employee record. An employee without an end date is not a leaver, even when their status is **Terminated**, so fill it in when someone leaves.

Below the numbers, charts show the new hires, leavers, sickness and leave over time. Bars show the headcount per department and employment type, the sickness and leavers per department, and the leave days per leave type.

---

## Whose records count

The numbers cover the legal entity chosen at the top of the WeldHR sidebar, and only entities you have access to. To open Analytics at all, a role needs the WeldHR **Analytics** permission and permission to read employees. The sickness numbers also need permission to read sick reports, and the leave days permission to read leave; without it those numbers are left out. Roles are set in [Team and permissions](/settings/team-and-permissions).

---

## Next steps

- [Employees and departments](/weldhr/employees)
- [Leave and sick reports](/weldhr/leave-and-absence)
