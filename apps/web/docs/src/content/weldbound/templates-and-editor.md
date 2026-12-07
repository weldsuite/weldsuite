---
title: Templates and the editor
description: Build emails block by block, personalise them with merge tags, add images, preview on desktop and mobile, and reuse layouts as templates. The footer with the unsubscribe link and your postal address is added for you.
screenshots_todo:
  - file: weldbound-editor.png
    shows: The block editor with the Blocks list, a newsletter on the canvas and the settings of the selected block
  - file: weldbound-preview.png
    shows: The editor's Preview with the Desktop and Mobile switch
---

WeldBound emails are built from blocks: a logo, a heading, some text, an image, a button. The same editor is used for templates and for the content of each campaign. {% .lead %}

---

## Templates

**Templates** holds the layouts you reuse.

1. Click **New template**.
2. Give it a **Name** and choose where to **Start from**: a **Blank page**, or one of the ready-made layouts (**Simple newsletter**, **Announcement** or **Plain letter**).
3. Click **Create template**, build the email and save it.

From the list you can **Duplicate** a template to make a variant, or delete it. A campaign started from a template gets its own copy of the content, so changing or deleting the template later does not change the campaign.

---

## The editor

The editor has three columns: the **Blocks** you can add, the email itself in the middle, and the settings of the selected block on the right.

| Block | Use it for |
| --- | --- |
| **Logo** | Your logo, with a width, the alignment and an optional link |
| **Heading** | A title, at level H1, H2 or H3 |
| **Text** | Paragraphs with bold, italic, underline, lists, links and text colour |
| **Image** | A picture, at full width or a set width, with alternative text and an optional link |
| **Button** | A link that looks like a button: label, link, colours and corner radius |
| **Divider** | A horizontal line |
| **Spacer** | Empty space of a set height |
| **Columns** | Two or three columns side by side, each holding headings, text, images, buttons and spacers |
| **Social links** | Links to Facebook, Instagram, LinkedIn, X, YouTube, TikTok or your website |
| **HTML** | Your own HTML. Email apps only support part of HTML, so send a test before you use it |
| **Footer** | Extra footer text and its alignment, see [The footer](#the-footer) |

- A new block goes after the selected one. Drag a block by its handle to move it, or use **Move up** and **Move down**. **Duplicate** and **Delete** are in the block's menu.
- **Email settings** sets the background colour, content colour, text colour, link colour, content width and font of the whole email.
- An email holds up to 200 blocks.
- When a block has a problem, the editor shows **Problems found**. **Show the block** takes you to it. You can save once the problems are fixed.

---

## Images

In a **Logo** or **Image** block, click **Upload** to add a PNG, JPEG, GIF or WebP image of up to 5 MB, or enter the `https://` address of an image that is already online. Uploaded images are stored by WeldBound and shown from its own address, so they work in every email app.

Fill in **Alternative text**. Many email apps hide images until the reader allows them, and screen readers read the text out.

---

## Merge tags

Merge tags put each recipient's details into the email. Click **Insert merge tag** in a text block, the subject or the preview text, or type them yourself:

| Merge tag | Inserts |
| --- | --- |
| `{{ contact.first_name }}` | First name |
| `{{ contact.last_name }}` | Last name |
| `{{ contact.email }}` | Email address |
| `{{ contact.company }}` | Company |
| `{{ workspace.name }}` | Workspace name |
| `{{ campaign.subject }}` | Campaign subject |
| `{{ links.unsubscribe }}` | Unsubscribe link |
| `{{ links.preferences }}` | Preferences link |
| `{{ links.web_view }}` | View in browser link |

The subject and the preview text take the contact tags and `{{ workspace.name }}`; the links and the campaign subject only work in the email itself.

Filters change a value. Add them after a `|`:

| Filter | What it does |
| --- | --- |
| `default("…")` | Uses the text in quotes when the value is empty |
| `upper` | CAPITALS |
| `lower` | lower case |
| `title` | Capitalises Each Word |

```text
Hi {{ contact.first_name | default("there") }},
```

Any other tag or filter, such as a misspelled one, stops the campaign at the **Merge tags** check, so nobody receives an email with a broken tag.

---

## Preview

Switch the editor from **Edit** to **Preview** to see the email as it is sent. Choose **Desktop**, or **Mobile** for a phone 375 px wide. The preview uses sample contact data. **Things to check** lists what WeldBound noticed, such as a missing alternative text.

The preview is close, but every email app is a little different. Before you send a campaign, send yourself a test from its **Review** step, see [Send a campaign](/weldbound/campaigns#send-a-test).

---

## The footer

Every email ends with a footer that WeldBound adds by itself: the unsubscribe link, the preferences link and your postal address, with the **Footer text** from the settings. It cannot be removed. The law requires it in marketing email, and mailbox providers expect it.

A **Footer** block only adds extra text to that footer and sets its alignment. Your postal address and footer text are set in **Settings → Apps → WeldBound**, see [Set up WeldBound](/weldbound/get-started#sender-and-postal-address).

---

## Next steps

- [Send a campaign](/weldbound/campaigns)
- [Campaign reports](/weldbound/campaign-reports)
