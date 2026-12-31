---
title: Share files
description: Share files and folders with teammates as viewer or editor, set general access, and send public links to people outside the workspace.
---

New files and folders are open to everyone in your workspace who has WeldDrive access. You decide who else gets in, and what they can do, per file or folder. {% .lead %}

---

## Share with teammates

1. Right-click a file or folder and choose **Share**.
2. In the field at the top, type a teammate's name or email and pick them from the list. Pick more people the same way.
3. Choose **Viewer** or **Editor** at the right of the field.
4. With **Notify people** ticked, each person gets a notification in WeldSuite and on their phone that opens the file. Type a note in **Message** to send with it, or untick **Notify people** to share without telling them.
5. Click **Share**. **Cancel** or the back arrow goes back without sharing.

The item now shows under **Shared with me** for them.

{% video src="/videos/help/welddrive-share-files.mp4" poster="/videos/help/welddrive-share-files.jpg" title="How to share a file in WeldDrive" caption="Right-click a file, pick a teammate, choose what they can do, and share it." /%}

| Role | Can do |
| --- | --- |
| **Owner** | The person who uploaded the file or created the folder. Everything, always. |
| **Editor** | Open, download, rename, move, delete, and share it with others |
| **Viewer** | Open and download it |

The list under the field shows everyone who has a role. To change someone's role or take their access away, use the menu next to their name. To drop something that was shared with you, open **Share** and pick **Remove me**.

---

## General access

The menu under **General access** in the share dialog decides what the rest of the workspace can do:

| Option | What it means |
| --- | --- |
| **Editor** | The default. Anyone with WeldDrive access can open and change it. |
| **Viewer** | Anyone with WeldDrive access can open it. Only the owner and editors can change it. |
| **Restricted** | Only the owner and the people added in the dialog can open it. |

If you can only view an item, the dialog shows who has access but you can't change it.

---

## Folders

Sharing a folder shares everything in it, including subfolders. People who got access through a folder show **Via** and the folder's name.

Making a folder **Restricted** restricts everything in it too, whatever each file's own setting is. The owner of a folder can edit whatever teammates put in it.

{% callout title="Admins" %}
Workspace owners and admins can open every file and folder in WeldDrive, so a former teammate's restricted files never get lost.
{% /callout %}

Files that belong to another app, such as a WeldFlow project file or a WeldMail attachment, follow that app's access instead, so they can't be shared from WeldDrive. You can still copy their link.

---

## Share a file outside the workspace

A **Public link** opens one file for anyone who has the link, without a WeldSuite account. Owners and editors of a file can make one.

1. Right-click a file and choose **Share**.
2. Click **Public link** at the bottom of the dialog, and turn it on.
3. Click **Copy public link** and send it. The back arrow returns to the people.

The person who opens it sees images, PDFs, video and audio right in the browser, and gets a **Download** button for the rest.

Under the link you can set:

- **Password**: click **Add password**. People then have to type it before they see the file. It needs at least 6 characters; send it separately from the link. **Change** or **Remove** it at any time.
- **Expires**: pick the last day the link works. It stops at the end of that day. **Remove date** makes it work until you turn it off.
- **Allow download**: turn it off to leave only the preview. Files a browser can't show can then not be opened at all, and what a browser shows can still be saved.

The dialog also shows how often the link was opened (**Views**) and downloaded (**Downloads**), and when it was **Last opened**.

Turn **Public link** off to stop the link. Turning it on again makes a new link, so the old one keeps failing.

Public links are for files uploaded to WeldDrive. Folders, documents, sheets and files that belong to another app don't get one.

{% callout title="Admins" %}
Workspace owners and admins can turn public links off for the whole workspace in **Settings → Apps → WeldDrive**, with **Allow public links**. That stops every public link at once, and turning them on again doesn't bring the old links back.
{% /callout %}

---

## Next steps

- [Upload and organize files](/welddrive/manage-files)
- [WeldDrive overview](/welddrive)
- [Team and permissions](/settings/team-and-permissions)
