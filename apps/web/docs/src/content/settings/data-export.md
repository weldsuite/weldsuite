---
title: Export all your workspace data
description: Download a complete copy of everything in your workspace, every record and every file, in open formats. Who can do it, how it works and what the ZIP contains.
---

A workspace owner can download a complete copy of the workspace: every record of every app and all of its files, in one ZIP, in open formats you can read without WeldSuite. {% .lead %}

{% callout title="Before you start" %}
- Only the **workspace owner** can export the workspace. Admins and other members don't see the button.
- The export contains **everyone's** data in the workspace, private messages and mailboxes included. Treat the file like a backup of the whole company.
- Starting an export and downloading it are sensitive actions, so WeldSuite may ask you to confirm your sign-in, or your second factor, again.
{% /callout %}

---

## Start an export

1. Open **Settings** → **Data export**.
2. Click **Export workspace data**.
3. Read what the export contains and click **Start export**.

Only one export can run at a time. The new export shows in the list as **Waiting to start**, then **Building**. Large workspaces, with many files or years of mail, can take a while. You can close the page: WeldSuite sends an email to the person who started the export as soon as it is **Ready**.

---

## Download it

A **Ready** export shows its size and the date it is available until. Open the **⋮** menu at the end of its row and click **Download** to save the ZIP.

- An export can be downloaded for **7 days** after it is ready. After that it is deleted and shows as **Expired**.
- The ZIP can be many gigabytes. Your browser downloads it directly, so use a connection and a disk that can handle it.
- You can download it more than once within the 7 days, and start a new export at any time.

---

## What is inside the ZIP

| Path | What it holds |
| --- | --- |
| `manifest.json` | Describes the whole export: every table with its columns, number of rows, size and SHA-256 checksum, and every file with its size. |
| `master/` | The workspace's rows from WeldSuite's shared database: the workspace itself, its members, its plan and similar. |
| `tenants/<workspace id>/` | The workspace's own database, table by table. |
| `files/<bucket>/<key>` | Every file of the workspace, such as WeldDrive files, attachments and recordings, under the path it is stored at. `<bucket>` is `private` or `public`, the storage the file was kept in. |

### The tables

Each table is a gzipped text file. A large table is split into parts, named `<table>.<nnnn>.tsv.gz` and numbered from `0000`, for example `contacts.0000.tsv.gz`. The files use the PostgreSQL `COPY` text format:

- One row per line, columns separated by a tab.
- `\N` stands for an empty value (NULL).
- A backslash starts an escape: `\t` for a tab, `\n` for a new line and `\\` for a backslash.
- Text is UTF-8, and timestamps are in UTC in ISO format.

Open them in a spreadsheet by importing them as tab-separated text, load them into PostgreSQL with `COPY`, or read them with any scripting language. The `manifest.json` lists the column names and order of every table, and the checksums (of the uncompressed text) let you check that no table was damaged in the download.

### What is not in it

- The original copies of received email, the raw message files WeldMail keeps next to each message. The messages themselves, their text and their attachments are in the export.
- Attachments still held back for a virus scan.
- Files deleted after the export was made. The download reads the files when you download, so a file changed since then comes as it is now.

---

## What stays encrypted

Some data is kept encrypted with keys that belong to WeldSuite, such as the tokens of services you connected and the contents of WeldPass vaults. In the export it stays encrypted, so it can't be read outside WeldSuite.

---

## Keep it safe

The export holds everyone's data in the workspace, including private chat messages, mailboxes and HR data. Store the ZIP in a place only the right people can reach, don't send it by email, and delete your copy when you no longer need it.

---

## Delete an export early

Open the **⋮** menu at the end of the export's row, click **Delete** and confirm. The ZIP is removed at once and can no longer be downloaded. Deleting a failed export clears it from the list.

---

## Next steps

- [Where your data is stored](/settings/data-location)
- [Single sign-on](/settings/single-sign-on)
- [Activity log](/settings/activity-log)
