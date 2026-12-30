---
title: Analytics
description: See how many pull requests are merged, how long that takes and how many issues are completed, per repository, person and team.
---

**Analytics** in the WeldMerge sidebar shows how fast work gets done, on one page: how many pull requests are merged, how many issues are completed, and how long both take. {% .lead %}

{% figure src="/images/help/weldmerge-analytics.png" alt="The WeldMerge Analytics page with numbers for merged pull requests, time to merge, open pull requests, completed issues, time to complete an issue and open issues, charts over time and bars per repository, author, assignee and team" caption="Analytics for the last 30 days, compared with the 30 days before." /%}

---

## Open Analytics

Click **Analytics** in the WeldMerge sidebar. The page opens on the last 30 days, compared with the 30 days before.

- **Pick a range** with the date button at the top: a preset such as **This month** or **Last quarter**, or a **Custom range**.
- **Compare with previous period** shows how each number changed against the period of the same length just before. Turn it off to see the numbers alone.
- Days follow your workspace's time zone, which the page shows under its title.

The numbers are read when you open the page. **Refresh** reads them again.

---

## What the numbers mean

| Number | What it counts |
| --- | --- |
| **Pull requests merged** | How many pull requests were merged in the range. |
| **Time to merge** | How long those pull requests took from the moment they were opened until they were merged: the median, so one very long one does not change it much. Lower is better. |
| **Open pull requests** | How many pull requests are open right now, drafts included. It doesn't change with the range. |
| **Issues completed** | How many issues were completed in the range. |
| **Time to complete an issue** | How long those issues took from the moment someone started on them until they were completed. Issues that were never set to started are left out. |
| **Open issues** | How many issues are not completed or cancelled right now. It doesn't change with the range. |

Pull requests count in the repositories that are connected to WeldMerge now. When you disconnect a repository, its pull requests leave the numbers.

Below the numbers, charts show the pull requests opened and merged, the time to merge and the completed issues over time. Bars show the merged pull requests per repository and author, the time to merge per repository, the completed issues per assignee, and the open issues per team.

---

## What counts for you

Everyone who may read pull requests sees the numbers of every connected repository, and everyone who may read issues sees those of every team. If you can read only one of the two, you see only those numbers.

To open Analytics at all, a role needs the WeldMerge **Analytics** permission. Roles are set in [Team and permissions](/settings/team-and-permissions).

---

## Next steps

- [Pull requests and reviews](/weldmerge/pull-requests)
- [Issues and cycles](/weldmerge/issues)
- [WeldInsights](/weldinsights), the headline numbers of all your apps together
