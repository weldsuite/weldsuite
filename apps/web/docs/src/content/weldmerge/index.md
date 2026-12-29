---
title: WeldMerge
description: Follow pull requests from GitHub, GitLab, Bitbucket and Azure DevOps, plan the work as issues, and ship releases.
---

WeldMerge brings the pull requests of your Git repositories into WeldSuite and puts issues, cycles and releases next to them. You see what needs your review, review and merge without leaving WeldSuite, and tell customers when their fix has shipped. {% .lead %}

{% figure src="/images/help/weldmerge-pull-requests.png" alt="WeldMerge Pull requests on the Open tab, listing pull requests from four repositories with their linked issue, checks, reviewers, size of the change, author and last update" caption="Pull requests from every repository you follow, in one list." /%}

---

## What you can do

- **Connect** GitHub, GitLab (cloud or self-managed), Bitbucket and Azure DevOps, and choose the repositories to follow.
- **See what needs you** in one inbox: review requests, failed checks, requested changes and issues assigned to you.
- **Review and merge** pull requests: read the changed files, comment on lines, approve or request changes, and merge as yourself.
- **Plan work** as issues per team, on a list or a board, in time-boxed cycles.
- **Link** pull requests to issues by mentioning the issue key, such as `PLAT-209`. Merging moves the issue to **Done**.
- **Ship releases**: collect the merged pull requests, write the notes (or let AI write them), and publish them to WeldKnow or by email.
- **Scan for security problems** in dependencies and code, if security scanning is on for your workspace. See [Security scanning](/weldmerge/security).

---

## Where things are

| Sidebar item | What it shows |
| --- | --- |
| **Inbox** | What needs you right now |
| **Pull requests** | Pull requests from every repository you follow |
| **Issues** | Issues per team, as a list or a board |
| **Cycles** | Time-boxed groups of issues, with progress |
| **Releases** | Draft and shipped releases with their notes |
| **Security** | Findings from security scanning, once it is turned on for your workspace |
| **Analytics** | How many pull requests and issues get done, and how long they take |

WeldMerge's settings are in **Settings → Apps → WeldMerge**:

| Tab | What it holds |
| --- | --- |
| **Git providers** | Connections and the repositories WeldMerge follows |
| **Teams** | Teams and their issue keys |
| **Labels** | Labels for issues |
| **Your accounts** | Your own account on each provider |
| **Security scanning** | The security policy, when scanning is on |
| **Notifications** | WeldChat channels that receive WeldMerge updates |

You only see the tabs your role allows.

---

## Services outside the EU

GitHub, GitLab, Bitbucket and Azure DevOps (Microsoft) are companies outside the EU. On WeldSuite EU each one is switched off until a workspace owner or admin switches it on in **Settings → Services outside the EU**. Until then, the **Git providers** tab shows which ones are off, and connecting to them does not work.

Switching a service on means that repositories, pull requests, issues and their comments are exchanged with that provider.

---

## Who can do what

{% callout title="Default permissions" %}
Workspace admins can change these per role, see [Team and permissions](/settings/team-and-permissions). By default:

- **Owners and admins** can do everything, including connecting Git providers, choosing repositories, managing teams, labels and cycles, managing releases and changing the security policy.
- **Members** can see pull requests, review and merge them with their own linked account, create and edit issues, see releases, and see and triage security findings.
- **Viewers** can read pull requests, issues, cycles and releases. They cannot see security findings.
{% /callout %}

---

## Work from other apps

- **WeldChat**: post WeldMerge updates in a channel, such as review requests, merged pull requests, shipped releases and a daily digest. Set it up on the **Notifications** tab. In a channel, type `/merge` and a search term to share an issue or pull request, or `/issue` and a title to create an issue.
- **WeldDesk**: on a ticket, **Escalate to issue** creates a WeldMerge issue linked to the ticket and its company. Once the issue ships in a release, the ticket shows it.
- **WeldAgent**: assign an issue to an agent, and the agent picks it up as its task.
- **WeldConnect**: start a workflow when a release ships, or create and update issues from a workflow.

---

## Guides

| Guide | What it covers |
| --- | --- |
| [Connect Git providers](/weldmerge/connect-git-providers) | Connect a provider, add repositories, link your own account |
| [Pull requests and reviews](/weldmerge/pull-requests) | The inbox, the pull request list, reviewing and merging |
| [Issues and cycles](/weldmerge/issues) | Teams, labels, issues, the board, provider sync and cycles |
| [Releases](/weldmerge/releases) | Collect merged work, write notes, ship and publish |
| [Security scanning](/weldmerge/security) | Findings, pull request checks, SBOM export and the policy |
| [Analytics](/weldmerge/analytics) | Merged pull requests, completed issues and how long they take |

---

## Next steps

- [Connect Git providers](/weldmerge/connect-git-providers)
- [Pull requests and reviews](/weldmerge/pull-requests)
- [Issues and cycles](/weldmerge/issues)
