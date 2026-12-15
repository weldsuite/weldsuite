---
title: App secrets
description: Keep the secrets of your apps in WeldPass projects, per environment, with version history and an audit log.
---

**Projects** in WeldPass hold the secrets your apps need, such as API keys and database passwords, split by environment. Every change and every reveal is logged. {% .lead %}

---

## Who can use projects

App secrets have their own permissions, separate from the password manager. Owners and admins have all of them; members and viewers get none until an admin grants them in [Team and permissions](/settings/team-and-permissions).

| Permission | What it allows |
| --- | --- |
| **View secret names and metadata** | See projects, keys and notes, never the values. |
| **Reveal secret values** | Read and export values. Every reveal is written to the audit log. |
| **Create secrets and vault projects** | Add projects and secrets, and import `.env` files. |
| **Edit secrets** | Change values and restore earlier versions. |
| **Delete secrets** | Delete secrets and projects. |

Keeping **View** and **Reveal** apart lets a developer manage the list of keys without ever reading production values.

---

## Create a project

1. Click **Projects** in the WeldPass sidebar.
2. Click **New project**.
3. Enter a **Name** and, optionally, a **Description**.
4. Click **Create project**.

WeldPass creates three environments for you: development, preview and production. The list of projects shows each environment with its number of secrets. Click an environment to open the project there, or click the row to open the first one.

---

## Add secrets

Open a project. The **Secrets** tab shows the secrets of one environment; switch with **Environment**. Production is marked with a **Production** badge.

1. Click **Add secret**.
2. Enter the **Key**: letters, digits and underscores, the name your app reads, for example `PAYMENTS_API_KEY`.
3. Enter the **Value**.
4. Optionally add a **Note**. The note is shown next to the key and is not encrypted, so never put a secret in it.
5. Click **Save**.

To change a secret, click it. Leave **Value** blank to keep the current value.

### Import a .env file

1. Click **Import .env**.
2. Paste the contents of your `.env` file. Comments, quotes and `export` prefixes are handled.
3. Leave **Replace the environment** off to add and update keys only. Turn it on to also delete every key the file doesn't mention.
4. Click **Import**.

WeldPass shows how many keys were added, updated, left unchanged and removed, and lists any lines it skipped.

### Export an environment

Click **Export** to download the environment as a `.env` file. You need **Reveal secret values**, and the export is written to the audit log. Store the file safely and delete it when you are done.

---

## Reveal, copy and history

In the list, values are masked. On a secret's row:

- the eye icon reveals the value, and hides it again;
- the copy icon copies a revealed value;
- the history icon shows earlier versions. Click **Restore** to bring one back. Restoring makes a new version, so nothing in the history is overwritten.

---

## Audit log

The **Audit log** tab lists every write and every reveal in the project: the action, what it was about, who did it, from which IP address and when. Values are never recorded.

---

## Deleting

- Delete a secret from its row's actions menu (⋮). It is removed from the environment.
- Delete a project from its row's actions menu on the **Projects** page. The project and all its secrets, in every environment, can no longer be opened.

---

## Sync to hosting providers

Pushing an environment's secrets to Cloudflare or Vercel is not available on WeldSuite EU yet. Export the environment, or copy the values, to set them at your host.

---

## Next steps

- [WeldPass overview](/weldpass)
- [Team and permissions](/settings/team-and-permissions)
