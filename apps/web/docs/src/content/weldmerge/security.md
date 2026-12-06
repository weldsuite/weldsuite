---
title: Security scanning in WeldMerge
description: Find vulnerable dependencies, leaked secrets, risky code and disallowed licences in your repositories, and keep them out of pull requests.
---

Security scanning checks your connected repositories for vulnerable dependencies, secrets committed to code, insecure code patterns, risky infrastructure settings and licences your policy does not allow. It scans the default branch and every pull request, and reports what a pull request adds. {% .lead %}

Security scanning appears in WeldMerge once it is enabled for your workspace. You need permission to view it (`merge_security:read`); turning scanning on and changing the policy needs `merge_security:manage`.

---

## Turn scanning on for a repository

1. Open **Settings → Apps → WeldMerge** and choose the **Repositories** list under **Git providers**.
2. Switch on the **Security** toggle of each repository you want scanned. The first scan starts right away.
3. To scan again later, open the row menu and choose **Scan now**. A repository can be scanned manually once every few minutes; if you scan too soon, WeldMerge tells you how long to wait.

If your plan limits the number of scanned repositories, the toggle explains the limit when you reach it. You can also turn on scanning for every repository you add with **Scan every repository** in the policy.

---

## What is scanned

| Kind | What it finds |
| --- | --- |
| Dependency | Known vulnerabilities in your packages, with the version that fixes them |
| Secret | Passwords, tokens and keys committed to code |
| Code | Insecure patterns in source code |
| Configuration | Risky Dockerfile, Kubernetes and Terraform settings |
| Licence | Licences your policy does not allow |

Every finding has a severity: critical, high, medium, low or unknown. Findings that are known to be exploited in the wild are marked and count as at least high.

Secret values are never stored or shown in full; only a short preview is kept. Secrets are also never sent to AI.

---

## The overview

Open **Security** in the WeldMerge sidebar. The overview shows the number of open findings by severity, how many are known to be exploited, how many are past their deadline, the repositories that need attention and what the last scans found. Each number links to the findings it counts.

---

## Work through findings

**Security → Findings** lists every finding. Filter by repository, kind, severity and status, or search by title, package, rule or file. The filters are kept in the address, so you can share a filtered list.

- **Open a finding** to see the description, the affected package and versions, the code that matched, its history and the deadline.
- **Dismiss** a finding with a reason: *False positive*, *Accepted risk*, *Not affected* or *Won't fix*. Add a note and, if you want, a date on which the finding opens again. Dismissing needs permission to triage findings.
- **Reopen** a dismissed finding at any time.
- **Mark a secret as revoked (rotated)** once you have rotated it. Rotating the secret is what protects you; removing it from the code does not.
- **Select several findings** to dismiss, reopen or create issues for all of them at once. Secrets of the same rule in the same file are grouped, because one rotation closes them all.

### Create an issue from a finding

Choose **Create issue** on a finding, or on a selection, to open a WeldMerge issue with the details filled in. You can also link a finding to an issue that already exists.

### Ask AI

On a finding that is not a secret, **Explain** describes the problem in plain words and **Suggest a fix** proposes a change. Each answer uses AI and is charged in credits to your workspace; the page says so before you click.

---

## Pull requests

A pull request gets a **Security** tab. It shows the state of its scan, whether the check passed or failed, and the findings the pull request introduces compared with its base branch. The tab updates by itself while a scan runs.

On GitHub the result also appears as a **WeldMerge Security** check on the pull request. If the check is not shown, a GitHub owner has to approve the new **Checks** permission for the WeldMerge GitHub App; Settings shows a notice until they do. Until then pull requests still get the comment.

A pull request that introduces a finding also reaches the author's inbox, with the highest severity.

---

## Dependencies, SBOM and VEX

From the overview, open **Dependencies** for a repository to see every package the last full scan found, with its version, scope, licence and open findings. Filter by ecosystem, scope or direct dependencies.

Use **Export** to download:

- **SBOM (CycloneDX 1.6)** or **SBOM (SPDX 2.3)**, the list of packages in a standard format.
- **VEX (CycloneDX 1.6)**, which states which vulnerabilities affect you. Findings you dismissed as *Not affected* are included as such.

---

## The policy

**Settings → Apps → WeldMerge → Security** holds the policy for every repository of the workspace.

- **Pull requests** — scan pull requests, the severity from which the check fails, whether a failed scan fails the check, pull requests from forks, and whether development dependencies count.
- **What to scan for** — switch kinds on or off.
- **Paths and rules** — glob patterns to ignore (such as `vendor/**`) and rule or advisory ids to disable, one per line.
- **Licences** — allowed and denied SPDX licence ids, and whether a denied licence only reports or fails the check.
- **Automatic issues** — create an issue for new findings from a chosen severity, for a team of your choice.
- **Deadlines** — days to fix per severity, counted from when a finding was first seen. The defaults are 7 days for critical, 30 for high and 90 for medium; low has no deadline. Overdue findings are flagged and counted on the overview.
- **Storage** — keep the matching code lines with each finding. Secret values are never stored.

Members without permission to manage scanning can read the policy but not change it.

---

## Get notified

In **Settings → Apps → WeldMerge → Notifications**, a WeldChat subscription can include **New vulnerability found**: new critical or high findings on the default branch, and anything known to be exploited.
