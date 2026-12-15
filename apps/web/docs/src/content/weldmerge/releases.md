---
title: Releases
description: Collect the pull requests merged between two versions, write release notes, ship the release and publish the notes.
---

A release collects the pull requests merged in a repository between two refs, such as two tags. You write the notes or let AI draft them, ship the release, and publish the notes to WeldKnow or by email. {% .lead %}

Creating, shipping and publishing releases needs the **Create, ship and publish releases** permission. By default only owners and admins have it; members can read releases.

---

## Create a release

1. Open **Releases** in the WeldMerge sidebar.
2. Click **New release**.
3. Choose the **Team** and the **Repository**.
4. Enter a **Name**, such as "Spring release", and a **Version**, such as `v1.4.0`, if you use one.
5. Enter the **Base ref** and **Head ref**: a tag or branch, such as `v1.3.0` and `v1.4.0`. Leave both empty to include everything merged since the previous shipped release.
6. Click **Create release**.

The release opens as a **Draft**. The list on **Releases** has the tabs **All**, **Draft** and **Shipped**.

---

## What a release shows

| Section | What it holds |
| --- | --- |
| **Release notes** | The notes, in Markdown |
| **Pull requests** | The pull requests merged between the two refs |
| **Issues** | The WeldMerge issues linked to those pull requests |
| **Customers waiting** | WeldDesk tickets linked to an issue in the release |
| **Open security findings** | Critical and high findings still open on the repository, if security scanning is on. They do not block shipping. |

While the release is a draft, click **Refresh** to read the merged pull requests from the provider again.

---

## Write the notes

- Click **Edit notes**, write in Markdown, and click **Save notes**.
- Or click **Generate notes** to let AI write them from the pull requests and issues. This uses AI credits from your workspace wallet, and replaces any notes already there. You can edit the result afterwards.

---

## Ship the release

1. Click **Ship release**.
2. Confirm with **Ship**.

The release is marked as **Shipped** and can no longer be changed. Workflows in [WeldConnect](/weldconnect) that listen for a shipped release run, for example to tell customers whose tickets are included. A WeldDesk ticket linked to an issue in the release shows that it shipped.

---

## Publish the notes

1. Click **Publish**.
2. Choose where the notes go:
   - **Publish to WeldKnow**: choose the **Space** the page is created in.
   - **Send by email**: choose the mail account to **Send from**, enter the **Recipients** (separated by commas or spaces) and a **Subject**.
3. Click **Publish**.

You can choose both. Write or generate the notes first; publishing needs them. Sending by email needs a connected [WeldMail](/weldmail) account.

---

## Delete a release

Click the bin icon on the release and confirm. The release and its notes are removed; the pull requests stay as they are.

---

## Next steps

- [Pull requests and reviews](/weldmerge/pull-requests)
- [Security scanning](/weldmerge/security)
- [WeldMerge overview](/weldmerge)
