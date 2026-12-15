---
title: Security scanning in WeldMerge
description: Find vulnerable dependencies, leaked secrets, risky code and disallowed licences in your repositories, and keep them out of pull requests.
---

Security scanning checks your connected repositories for vulnerable dependencies, secrets committed to code, insecure code patterns, risky infrastructure settings and licences your policy does not allow. It scans the default branch and every pull request, and reports what a pull request adds. {% .lead %}

Security scanning appears in WeldMerge once it is enabled for your workspace. Until then, the **Security** item is missing from the WeldMerge sidebar.

---

## Who can do what

| Permission | What it allows | By default |
| --- | --- | --- |
| **View security findings, scans and dependencies** | See findings, export the SBOM, ask AI to explain a finding | Owners, admins and members |
| **Triage security findings** | Dismiss and reopen findings, create issues from them | Owners, admins and members |
| **Manage security scanning** | Turn scanning on per repository, start scans, change the policy | Owners and admins |

Viewers cannot see security findings. Workspace admins can change this per role, see [Team and permissions](/settings/team-and-permissions).

---

## Turn scanning on for a repository

1. Open **Settings → Apps → WeldMerge** and stay on the **Git providers** tab.
2. In the **Repositories** list, switch on **Security** for each repository you want scanned. The first scan starts right away.
3. To scan again later, open the row menu and choose **Scan now**. A repository can be scanned by hand once every few minutes; if you scan too soon, WeldMerge tells you how long to wait.

If your plan limits the number of scanned repositories, WeldMerge tells you the limit when you reach it. To turn scanning on for every repository you add, switch on **Scan every repository** in the policy.

---

## What is scanned

| Kind | What it finds |
| --- | --- |
| **Dependency** | Known vulnerabilities in your packages, with the version that fixes them |
| **Secret** | Passwords, tokens and keys committed to code |
| **Code** | Insecure patterns in source code |
| **Configuration** | Risky Dockerfile, Kubernetes and Terraform settings |
| **Licence** | Licences your policy does not allow |

Every finding has a severity: **Critical**, **High**, **Medium**, **Low** or **Unknown**. Findings that are known to be exploited in the wild are marked **Known exploited** and count as at least high.

Secret values are never stored or shown in full; only a short preview is kept. Secrets are also never sent to AI.

---

## The overview

Open **Security** in the WeldMerge sidebar. The overview shows the open findings by severity and by kind, how many are known to be exploited, how many are past their deadline, the repositories that need attention and what was opened and fixed in the last 30 days. Each number links to the findings it counts.

---

## Work through findings

**Security → Findings** lists every finding on the default branches. Filter by repository, kind, severity and status, tick **Known exploited only**, or search by title, package, rule or file. The filters are kept in the address, so you can share a filtered list.

- **Open a finding** to see the description, the affected package and versions, the code that matched, the CVSS score, its history and its deadline.
- **Dismiss** a finding with a reason: **False positive**, **Accepted risk**, **Not affected** or **Won't fix**. Add a note and, if you want, a **Reopen on** date on which the finding opens again.
- **Reopen** a dismissed finding at any time.
- **Mark as revoked** a secret once you have rotated it. Rotating the secret is what protects you; removing it from the code does not, because it stays in the git history.
- **Select several findings** to **Dismiss**, **Reopen** or **Create issues** for all of them at once.
- Tick **Rule and file** to group findings of the same rule in the same file. This helps with secrets, where one rotation can close many findings.

### Create an issue from a finding

Choose **Create issue** on a finding, or on a selection, to open a WeldMerge issue with the details filled in. You can also **Link existing issue**.

### Ask AI

On a finding that is not a secret, **Explain** describes the problem in plain words and **Suggest a fix** proposes a change. Each answer uses AI and is charged in credits to your workspace; the page says so before you click.

---

## Pull requests

A pull request gets a **Security** tab. It shows the state of its scan, whether the check passed or failed, and the findings the pull request introduces compared with its base branch. The tab updates by itself while a scan runs.

The result also appears on the pull request at the provider, as a status and one comment with the findings. On GitHub the status is the **WeldMerge Security** check. If the check is not shown, a GitHub owner has to approve the new **Checks** permission for the WeldMerge GitHub App; the policy page shows a notice until they do. Until then, pull requests still get the comment.

A pull request that introduces a finding also reaches the author's inbox, with the highest severity.

---

## Dependencies, SBOM and VEX

On the overview, click **Dependencies** next to a repository to see every package the last full scan found, with its version, scope, licence and open findings. Filter by ecosystem or scope, or tick **Direct dependencies only**.

Use **Export** to download:

- **SBOM (CycloneDX 1.6)** or **SBOM (SPDX 2.3)**, the list of packages in a standard format.
- **VEX (CycloneDX 1.6)**, which states which vulnerabilities affect you. Findings you dismissed as **Not affected** are included as such.

---

## The policy

**Settings → Apps → WeldMerge → Security scanning** holds the policy for every repository of the workspace. Click **Save policy** after a change.

| Section | What you set |
| --- | --- |
| **Pull requests** | Whether to scan pull requests, the severity from which the check fails, whether a failed scan fails the check, pull requests from forks, whether development dependencies count, and **Scan every repository** |
| **What to scan for** | Which kinds to scan for |
| **Paths and rules** | Glob patterns to ignore (such as `vendor/**`) and rule or advisory ids to disable, one per line |
| **Licences** | Allowed and denied SPDX licence ids, and whether a denied licence only reports or fails the check |
| **Automatic issues** | Create an issue for new findings from a chosen severity, for a team of your choice or the repository's team |
| **Deadlines** | Days to fix per severity, counted from when a finding was first seen. The defaults are 7 days for critical, 30 for high and 90 for medium; low has no deadline. Overdue findings are flagged and counted on the overview. |
| **Storage** | Whether to keep the matching code lines with each finding. Secret values are never stored. |

Members without permission to manage scanning can read the policy but not change it.

---

## Get notified

On the **Notifications** tab of **Settings → Apps → WeldMerge**, a WeldChat channel subscription can include **New vulnerability found**: new critical or high findings on the default branch, and anything known to be exploited.

A release shows the critical and high findings still open on its repository when it shipped. They do not block shipping.

---

## Next steps

- [Pull requests and reviews](/weldmerge/pull-requests)
- [Connect Git providers](/weldmerge/connect-git-providers)
- [WeldMerge overview](/weldmerge)
