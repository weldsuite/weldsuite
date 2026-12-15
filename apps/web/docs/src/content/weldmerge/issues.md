---
title: Issues and cycles
description: Set up teams and labels, plan work as issues on a list or board, sync them with GitHub or GitLab, and group them into cycles.
---

Issues are the work you plan next to your code. Every issue belongs to a team, gets a key such as `PLAT-209`, and links to the pull requests that mention it. Cycles group a team's issues into a fixed period. {% .lead %}

---

## Set up teams

A team's key prefixes its issues: the team **PLAT** has issues `PLAT-1`, `PLAT-2` and so on. You need at least one team before anyone can create an issue.

1. Open **Settings → Apps → WeldMerge** and go to the **Teams** tab.
2. Click **New team**.
3. Enter a **Key** of two to ten letters or digits, starting with a letter.
4. Enter a **Name**, and if you want a **Description** and a **Colour**.
5. Click **Create team**.

The key is locked once the team has issues. A team can only be deleted while it has none.

Managing teams, labels and cycles needs the **Manage teams, labels and cycles** permission. By default only owners and admins have it.

---

## Set up labels

1. In **Settings → Apps → WeldMerge**, go to the **Labels** tab.
2. Click **New label**.
3. Enter a **Name** and pick a **Colour**.
4. Under **Team**, choose one team, or **Whole workspace** to use the label in every team.
5. Click **Create label**.

Deleting a label removes it from every issue that uses it.

---

## Create an issue

1. Open **Issues** in the WeldMerge sidebar.
2. Click **New issue**.
3. Choose the **Team** and enter a **Title**.
4. Add a **Description** if you want. It supports Markdown.
5. Set the **Status**, **Priority**, **Assignee**, **Cycle** and **Labels** as needed.
6. Click **Create issue**.

The new issue gets the next key of its team.

| Field | Values |
| --- | --- |
| **Status** | **Backlog**, **Todo**, **In progress**, **In review**, **Done**, **Canceled** |
| **Priority** | **No priority**, **Urgent**, **High**, **Medium**, **Low** |
| **Assignee** | A workspace member, or a WeldAgent agent that picks the issue up as its task |

---

## Find and organise issues

On **Issues**, switch between **List** and **Board**.

- **List** groups the issues by status.
- **Board** has a column per status. Drag a card to change its status or its order.

Filter by **Team**, **Assignee** (**Anyone**, **Assigned to me** or **Unassigned**), **Label** and **Cycle**, or type in the search box. Canceled issues are hidden until you click **Show canceled**.

---

## Work on an issue

Click an issue to open it. On the left you see the **Description**, **Sub-issues**, **Pull requests** and **Comments**. On the right:

- **Properties**: status, priority, assignee, labels, cycle, **Estimate** (in points), **Due date** and **Parent issue**. Changes save as you make them.
- **Provider issue**: the matching issue on GitHub or GitLab, when the issue is synced.
- **Linked records**: WeldDesk tickets, WeldCRM companies and WeldChat channels linked to the issue. Click **Link a record**, choose the **Type**, paste the record's id and give it a **Label**.
- **Customers**: the companies linked to the issue, directly or through its tickets.
- **Time**: if your role can see time tracking, click **Log time** to record time spent on the issue.

To break work down, click **Add sub-issue** under **Sub-issues**, type a title and press Enter. The header shows how many sub-issues are done.

To link a pull request, mention the issue key in its branch name, title or description. It then appears under **Pull requests**, and merging it moves the issue to **Done**, unless the key follows words like "refs" or "part of". See [Link pull requests to issues](/weldmerge/connect-git-providers#link-pull-requests-to-issues).

**Delete issue** removes the issue and its comments. Its sub-issues stay.

---

## Sync issues with GitHub or GitLab

An admin chooses the **Issue sync** of each GitHub or GitLab repository on the **Git providers** tab:

- **Off**: issues are not synced.
- **Import**: issues from the provider come into WeldMerge. Changes made in WeldMerge stay in WeldMerge.
- **Two-way**: issues, status, labels and comments flow both ways.

**Import issues** in the repository's row menu brings in the issues that are already on the provider.

On a WeldMerge issue that is not on the provider yet, the **Provider issue** card lets you choose a repository with two-way sync and click **Create issue** to create it there. **Stop syncing** keeps the issue on both sides, but changes no longer flow between them. Comments that come from the provider show the provider's name.

Bitbucket and Azure DevOps repositories do not sync issues.

---

## Plan with cycles

A cycle is a fixed period of work for one team, such as a two-week sprint.

1. Open **Cycles** in the WeldMerge sidebar.
2. Click **New cycle**.
3. Choose the **Team**, and enter an optional **Name**.
4. Pick the **Starts** and **Ends** dates.
5. Click **Create cycle**.

Cycles show as **Upcoming**, **Current** or **Past**, each with its progress, such as "4 of 10 issues done". Add issues to a cycle with the **Cycle** field of the issue, or filter the issue list by cycle to see what is in it. Deleting a cycle keeps its issues; they just lose the cycle.

---

## Next steps

- [Pull requests and reviews](/weldmerge/pull-requests)
- [Releases](/weldmerge/releases)
- [WeldMerge overview](/weldmerge)
