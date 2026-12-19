---
title: Analytics
description: See how your sales are going, with deals won, win rate, deal size, sales cycle, the open pipeline, new leads and completed activities.
---

**Analytics** in the WeldCRM sidebar shows how your sales are going, on one page: what you won, how fast, what is still open, and how many new leads came in. {% .lead %}

{% figure src="/images/help/weldcrm-analytics.png" alt="The WeldCRM Analytics page with numbers for won value, deals won, win rate and new leads, charts over time and bars per stage and owner" caption="Analytics for the last 30 days, compared with the 30 days before." /%}

---

## Open Analytics

Click **Analytics** in the WeldCRM sidebar. The page opens on the last 30 days, compared with the 30 days before.

- **Pick a range** with the date button at the top: a preset such as **This month** or **Last quarter**, or a **Custom range**.
- **Compare with previous period** shows how each number changed against the period of the same length just before. Turn it off to see the numbers alone.
- Days follow your workspace's time zone, which the page shows under its title.

The numbers are read when you open the page. **Refresh** reads them again.

---

## What the numbers mean

| Number | What it counts |
| --- | --- |
| **Won value** | The total of the deals won in the range, by the day each deal closed. Each currency is added up on its own. |
| **Deals won** | How many deals were won in the range. |
| **Win rate** | Of the deals closed in the range, the share that was won (won ÷ won and lost). |
| **Average deal size** | The average value of the deals won in the range. |
| **Open pipeline** | The total of the deals that are open right now. It doesn't change with the range. |
| **Sales cycle** | How long the deals won in the range took, from being created to being won: the median, with the average under it. Shorter is better. |
| **New leads** | How many leads were created in the range. |
| **Lead conversion** | Of the leads created in the range, the share that has been converted so far. A recent range reads low until its leads have had time to convert. |

A deal counts on the day it closed: its actual close date, set when it moves to a won or lost stage, or else its expected close date.

Below the numbers, charts show the won value and the new leads day by day, and bars show the open pipeline per stage and per owner, the won value per owner, and the activities each person completed. Records without an owner show as **Not set**.

---

## Whose records count

The numbers count the same deals, leads and activities your lists show you:

- If you see every deal in WeldCRM, the numbers cover every deal. If you see only your own deals, they cover only yours. The same goes for leads and activities.
- Deleted records never count.

So two people can see different numbers on the same page. Who sees which records is set in their role: see [Team and permissions](/settings/team-and-permissions).

To open Analytics at all, a role needs the WeldCRM **Analytics** permission. Workspace owners, admins, members and viewers have it.

---

## Next steps

- [Pipelines and deals](/weldcrm/sales-pipeline)
- [Companies and people](/weldcrm/manage-contacts)
