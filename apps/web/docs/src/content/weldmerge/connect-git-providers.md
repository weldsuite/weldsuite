---
title: Connect Git providers
description: Connect GitHub, GitLab, Bitbucket or Azure DevOps to WeldMerge, choose the repositories to follow, and link your own account.
---

WeldMerge reads pull requests from the places your code lives. An admin connects each provider once for the workspace and chooses the repositories; every member then links their own account so reviews and merges are made as them. {% .lead %}

---

## Before you start

- You need permission to **Connect git providers and choose repositories**. By default only owners and admins have it.
- On WeldSuite EU, a workspace owner or admin first switches the provider on in **Settings → Services outside the EU**. GitHub, GitLab, Bitbucket and Azure DevOps all run outside the EU. The **Git providers** tab names the providers that are still switched off.

---

## Connect a provider

1. Open **Settings → Apps → WeldMerge** and stay on the **Git providers** tab.
2. Find the card of your provider and click **Connect GitHub**, **Connect GitLab**, **Connect Bitbucket** or **Connect Azure DevOps**.
3. Finish the steps on the provider's site, then you return to WeldMerge.

What happens next depends on the provider:

| Provider | How it connects |
| --- | --- |
| **GitHub** | Installs the WeldMerge GitHub App on your organisation. Choose the organisation and the repositories the app may read. A workspace has one GitHub connection. |
| **GitLab** | Sign in to GitLab.com and approve access. For your own GitLab server, click **Self-managed GitLab** and enter its address and an access token with the `api` scope. |
| **Bitbucket** | Sign in to Bitbucket and approve access to your workspaces. |
| **Azure DevOps** | Sign in with your Microsoft account. If it belongs to more than one organisation, choose the one to connect and click **Use this organisation**. |

The card then shows the account, the number of repositories and a status: **Connected**, **Needs attention**, **Suspended** or **Revoked**. When a connection stops working, click **Reconnect**.

{% callout title="GitHub says the installation could not be confirmed" %}
WeldMerge checks that you can manage the GitHub installation you return with. If it can't, link your own GitHub account on the **Your accounts** tab first, then click **Connect GitHub** again.
{% /callout %}

---

## Add repositories

1. On the provider's card, click **Add repositories**.
2. Search for the repositories you want and tick them. Private repositories are marked **Private**; ones you already follow show **Added**.
3. Choose a **Team** for them, if you want their pull requests to show under a team.
4. Leave **Sync pull requests** on.
5. Click **Add selected**.

WeldMerge loads the open and recently merged pull requests right away, and keeps them up to date when they change on the provider.

---

## Manage repositories

The **Repositories** list under the provider cards shows every repository WeldMerge follows.

| Column | What you can do |
| --- | --- |
| **Team** | Choose the team the repository belongs to. |
| **Issue sync** | GitHub and GitLab only. **Off**, **Import** (issues from the provider come into WeldMerge, changes made here stay here) or **Two-way** (issues, status, labels and comments flow both ways). |
| **Pull requests** | Switch pull request syncing on or off. |
| **Security** | Switch security scanning on or off, if it is on for your workspace. See [Security scanning](/weldmerge/security). |
| **Last synced** | When WeldMerge last read the repository. |

The row menu has:

- **Sync now** to read the repository's pull requests again.
- **Import issues** to bring in the issues already on GitHub or GitLab.
- **Scan now** to start a security scan.
- **Remove** to stop following the repository. Its pull requests and security findings are removed from WeldMerge; nothing changes on the provider.

---

## Link pull requests to issues

A pull request links to a WeldMerge issue when its branch name, title or description mentions the issue key, such as `PLAT-209`. Upper or lower case both work, so a branch called `plat-209-fix-tabs` counts.

When the pull request is merged, the issue moves to **Done**. It does not when the key follows "refs", "ref", "references", "part of", "related to" or "relates to". A key in the branch name always closes the issue.

---

## Link your own account

Every member does this once, on the **Your accounts** tab of **Settings → Apps → WeldMerge**. It tells WeldMerge which review requests and pull requests are yours, and lets you review and merge from WeldMerge as yourself.

1. Open **Settings → Apps → WeldMerge → Your accounts**.
2. Click **Link GitHub** (or **Link GitLab**, **Link Bitbucket**, **Link Azure DevOps**).
3. Sign in on the provider and approve access.

The account then shows as **Verified**. For your own GitLab server, click **Link self-managed GitLab** and enter its address and a personal access token with the `api` scope.

If WeldMerge's **Inbox** shows **Connect your GitHub account**, click **Sign in with GitHub** to do the same from there. A GitHub username that was typed in rather than confirmed shows **Typed, not verified**; click **Verify with GitHub** to keep it.

To stop, click **Unlink**. Reviews and merges from WeldMerge stop working for that account until you link it again.

---

## Disconnect a provider

On the provider's card, click **Disconnect**. WeldMerge stops following the connection and its repositories. Nothing is removed from the provider, and on GitHub the app stays installed until you uninstall it there.

---

## Next steps

- [Pull requests and reviews](/weldmerge/pull-requests)
- [Issues and cycles](/weldmerge/issues)
- [WeldMerge overview](/weldmerge)
