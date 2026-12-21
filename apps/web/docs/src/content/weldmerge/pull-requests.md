---
title: Pull requests and reviews
description: Work through your WeldMerge inbox, find pull requests, review the changes and merge them as yourself.
---

WeldMerge keeps a copy of the pull requests in the repositories you follow. The inbox tells you which ones need you, and the pull request panel lets you read the changes, review them and merge, with your own account on the provider. {% .lead %}

To review and merge from WeldMerge, link your own provider account first. See [Link your own account](/weldmerge/connect-git-providers#link-your-own-account).

---

## The inbox

**Inbox** is the first page of WeldMerge. It lists what needs you, newest first:

| Item | Why it is there |
| --- | --- |
| **Review requested** | You were asked to review a pull request. |
| **Checks failed** | Checks failed on your pull request. |
| **Changes requested** | A reviewer asked for changes on your pull request. |
| **Assigned to you** | An issue is assigned to you. |
| **Merged** | Your pull request was merged. |
| **Security** | Your pull request introduced security findings. |

Click an item to see why it is there and open the pull request or issue. Opening an item marks it as read.

{% figure src="/images/help/weldmerge-inbox.png" alt="The WeldMerge inbox with review requests, failed checks, requested changes, a merged pull request and assigned issues, and an opened review request showing why it is in the inbox" caption="Click an inbox item to see why it is there, then open the pull request." /%}

Each item's menu has **Mark as read** or **Mark as unread**, **Snooze** (**Until tomorrow**, **Until next week** or **Pick a date…**) and **Archive**. Use the **Show** menu at the top to switch between **Inbox**, **Snoozed** and **Archived**; there you can **Wake now** a snoozed item or **Move back to inbox** an archived one. **Mark all read** clears the unread markers at once.

Review requests are matched to you by your linked account. If the inbox asks you to **Connect your GitHub account**, click **Sign in with GitHub**.

---

## Find a pull request

Open **Pull requests** in the sidebar. The tabs give five views:

- **Needs my review**
- **Mine**
- **Open**
- **Merged**
- **Closed**

Narrow the list by repository and team, or search by title. Each row shows the repository, the linked issue, the state of the checks, the reviewers, the size of the change, the author and when it was last updated.

{% figure src="/images/help/weldmerge-pull-requests.png" alt="The Pull requests list on the Open tab with the search box, the repository and team filters, and a row per pull request" caption="The Open tab, with the repository and team filters above the list." /%}

Click a row to open the pull request in a panel. Use the arrows in the panel to go to the previous or next pull request in the list, or expand it to full screen.

---

## The pull request panel

| Tab | What it shows |
| --- | --- |
| **Details** | Status, branches, review decision, checks, reviewers, labels, when it was last synced, and the conversation from the provider |
| **Description** | The author's description |
| **Files changed** | The diff, file by file, with comments on lines |
| **Checks** | Each check on the latest commit, such as builds and tests, with a link to its run on the provider |
| **Issues** | The WeldMerge issues the pull request is linked to |
| **Security** | What the pull request adds in security findings, if scanning is on |
| **Merge** | Merging, while the pull request is open and you may merge |

The menu at the top right has **Open on GitHub** (or the name of your provider) and a link you can copy.

---

## Read the changes

On **Files changed**, the list on the left shows every file with its status, such as **Added**, **Modified** or **Renamed**. Search the files by name, and press `j` and `k` to go to the next and previous file. Tick **Viewed** on a file you have read: it folds away, and the header counts how many you have viewed.

A large diff is folded until you click **Show diff**. Binary files and diffs too large to show are not shown; open them on the provider instead.

---

## See the checks

The **Checks** tab lists every check on the pull request's latest commit, such as GitHub Actions jobs, GitLab pipeline jobs, Bitbucket builds and Azure DevOps policies. Failed checks come first, then the ones still running. Each check shows its result, what reported it and how long it took. Click a check to open its run on the provider. You can also click the checks result on **Details** to go there.

The list is read from the provider when you open the tab, and refreshes while a check is still running.

---

## Review a pull request

You need permission to **Review pull requests** and a linked account on the provider.

1. On **Files changed**, point at a line and click the comment button next to it. Hold Shift and click a second line to comment on a range. Write your comment.
2. Click **Add to review** to keep it as a pending comment, or **Comment now** to post it right away.
3. Repeat for other lines. Pending comments show **Pending** until you submit.
4. Click the **Review changes** button at the top of the panel. It shows how many comments are pending.
5. Write a **Summary** and choose **Approve**, **Request changes** or **Comment**.
6. Click **Submit review**.

The review is posted on the provider as you. To answer someone, open the thread on **Details** or **Files changed** and click **Reply**. Files you attach to a comment are not posted on the pull request, only the text.

---

## Merge a pull request

You need permission to **Merge pull requests** and a linked account on the provider.

1. Open the **Merge** tab.
2. Choose a **Merge method**: **Create a merge commit**, **Squash and merge** or **Rebase and merge**. For a squash you can change the **Commit title** and **Commit message**.
3. Click **Merge pull request** and confirm.

WeldMerge merges on the provider as you. If checks are failing, the confirmation warns you and the button reads **Merge anyway**. A draft, a closed or an already merged pull request cannot be merged.

---

## Link issues

On the **Issues** tab, click **Link issue**, search by key or title, and pick the issue. Issues are also linked automatically when the branch, title or description mentions their key. **Closes on merge** marks the issues that move to **Done** when the pull request is merged. Use **Unlink** to remove a link.

---

## If you can't review or merge

- **Link your … account to review and merge as yourself**: link your account on the **Your accounts** tab of **Settings → Apps → WeldMerge**.
- **Reviewing and merging happen on the provider. WeldMerge shows what needs you.**: your role can only read pull requests.
- **The provider says this pull request cannot be merged right now**: there may be conflicts or branch rules on the provider. Open it there to see why.

---

## Next steps

- [Issues and cycles](/weldmerge/issues)
- [Releases](/weldmerge/releases)
- [Security scanning](/weldmerge/security)
