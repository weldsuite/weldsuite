---
title: Write and organize pages
description: Create pages and sub-pages, use the block editor, show live data, edit together, export, and rename, move, favorite or delete and restore pages.
---

A page has a title and a body you build from blocks. WeldKnow saves your changes as you type, so there is no save button. {% .lead %}

---

## Create a page

1. In the WeldKnow sidebar, point at **Private** or at a teamspace and click **+**. An empty **Private** section also shows a **New page** button.
2. The new page opens with the cursor in the title. Type a title and press Enter to start on the body.

{% video src="/videos/help/weldknow-write-pages.mp4" poster="/videos/help/weldknow-write-pages.jpg" title="How to write a page in WeldKnow" caption="Create a page in a teamspace, give it a title, and add a heading and a list from the / menu." /%}

To create a sub-page, point at a page in the sidebar and click its **+** (**Add page**). You can also type `/` in a page and pick **Page**: it creates a sub-page inside the page you are on.

To put many pages in at once, from Word, Notion or Confluence, see [Bring in pages](/weldknow/today#bring-in-pages).

A page without a title shows as **Untitled** until you give it one. You can add pages to your own **Private** section and to teamspaces where you are an owner or editor.

### Around the text

- **Add an icon** above the title picks an emoji for the page. Click the icon to change or remove it.
- Under the title you see the teamspace, when the page last changed and who changed it.
- The star at the top right adds the page to your favorites.
- **Pages under this one** at the bottom lists the sub-pages.
- When WeldKnow has a question about the page, it shows above the text. Click it to answer.

---

## Write with blocks

Type `/` anywhere in the body to open the block menu, then type a few letters to filter it.

{% figure src="/images/help/weldknow-block-menu.png" alt="The block menu opened with a slash under a heading, listing the Basic blocks from Paragraph and Page to Link to page and Callout" caption="Type / on a new line to pick the kind of block to add." /%}

| Group | Blocks |
| --- | --- |
| **Basic blocks** | Paragraph, sub-page (**Page**), check list, headings, table, bulleted and numbered lists, toggle list, quote, divider, **Link to page**, **Callout** |
| **Media** | Image, video, audio, code block, file, **Web bookmark** |
| **Embeds** | **Embed** (any website by its link), **YouTube**, **Vimeo**, **Loom**, **Figma**, **Google Drive**, **Google Maps**, **CodePen**, **Miro** |
| **Live data** | **CRM list**, **WeldPanel chart**, **Live table** (see [Show live data](#show-live-data)) |
| **Advanced** | **Table of contents**, toggle headings |
| **Inline** | **Date** (today's date), emoji |

An embed or bookmark asks for its link; it has to start with `https://`.

Images can be up to 10 MB (JPEG, PNG, GIF or WebP). Video, audio and file blocks take files up to 50 MB, such as MP4, MP3, PDF, ZIP, CSV and Word, Excel or PowerPoint files.

### Show live data

A live block shows data from another WeldSuite app inside the page. It is always up to date, so you never paste a table again.

| Block | Shows |
| --- | --- |
| **CRM list** | A list of companies or people from WeldCRM |
| **WeldPanel chart** | A saved insight from WeldPanel |
| **Live table** | A connected table from a WeldSheets spreadsheet, or the records of one of your own objects |

1. Type `/` and pick the block.
2. Search for the list, insight or table and click it. For a spreadsheet, pick the spreadsheet first and then one of its connected tables.

The block loads when you open the page and again when the records change. Use the buttons at its top right to refresh it, open the source in a new tab, or choose another source. It shows the first 50 rows. A chart gets new numbers when you open the page or refresh it.

You only see the blocks for apps your workspace uses and data you can read.

{% callout title="Everyone sees the data with their own access" %}
The page stores where the data comes from, not the data itself. A reader who can't see the source in its own app sees **No access** in its place, and two readers can see different rows.
{% /callout %}

### Shortcuts while you type

- `@` opens a list of pages. Pick one to link to it.
- `:` followed by at least two letters opens the emoji picker, for example `:smile`.
- In the title, Enter moves the cursor to the body.

### Format text

Select text to show a formatting bar above it. From there you can change the block type, set the text colour or highlight, add a link, and make text bold, italic or struck through.

**Ask Agent** on the same bar opens WeldAgent with the selected text, so you can ask about it or have it rewritten. See [Chat with WeldAgent](/weldagent/chat-with-weldagent).

### Find your way in a long page

On a wide screen, a thin outline of the page's headings runs down the left edge. The heading you are reading is highlighted. Point at a line to see the heading and the start of its text, and click it to jump there.

---

## Edit together

Several people can work on the same page at once. Everyone sees the others' changes as they are typed, and the avatars at the top right show who else is on the page.

Messages at the top left tell you about the connection:

- **Connecting…** while the page opens.
- **Reconnecting… Your changes are kept.** when the connection drops for a moment.
- **Live editing is unavailable right now, so this page is read-only.** when it can't connect. Reload the page later to edit again.

{% callout title="When you can only read" %}
A page says **You can read this page but not edit it.** when your role doesn't let you write in its teamspace. On a page in an open teamspace you have not joined, click **Join to edit** to join the teamspace as an editor.
{% /callout %}

---

## Version history

WeldKnow keeps earlier versions of a page: it takes one automatically while you write, at most every 10 minutes. To see them, open the three-dot menu at the top right of the page and pick **Version history**.

- To name a version yourself, type a **Version name** and click **Save version**.
- To go back, click **Restore** next to a version and confirm. The content you replace is kept as a version called **Before restore**. A restore changes the body of the page, not its title.

You can save and restore versions where you can write. On a page you can only read, and on a locked page, the list is there to look at.

---

## Export a page

Open the three-dot menu at the top right of the page:

- **Export as Markdown** downloads the page as a `.md` file.
- **Export as PDF** opens your browser's print dialog. Choose **Save as PDF** there.

A live block is exported as a table with the date and a link to its source. The file holds what you can see at that moment, so check it before you share it. A chart is exported as its numbers. Embeds and bookmarks become links.

---

## Rename, move and delete

Point at a page in the sidebar and open its three-dot menu (**Page actions**):

| Action | What it does |
| --- | --- |
| **Add to favorites** | Pins the page under **Favorites** at the top of the sidebar. **Remove from favorites** takes it off again. |
| **Rename** | Changes the title. You can also click the title on the page itself and type. |
| **Move to…** | Opens **Move page**: choose a **Space** and a **Parent page**, or **(Top level)**, and click **Move**. |
| **Delete** | Deletes the page and all its sub-pages. |

**Rename**, **Move to…** and **Delete** only show where you can write. You can move a page to your **Private** section or to any teamspace where you are an owner or editor, but not under itself or one of its own sub-pages. Moving a page takes its sub-pages along.

{% callout title="Check before you delete" type="warning" %}
Deleting a page also deletes every page under it. You can restore them from the trash.
{% /callout %}

---

## Restore a deleted page

Click **Trash** at the bottom of the WeldKnow sidebar. It lists the deleted pages in the teamspaces you can write in, including your **Private** section, newest first. Click **Restore** to bring a page back; it opens right away.

Restoring a page also brings back its sub-pages. If its parent page is still deleted, the page returns to the top level of its teamspace.

Pages from a deleted teamspace are not in the trash and can't be restored.

---

## Next steps

- [Teamspaces and members](/weldknow/teamspaces)
- [WeldKnow overview](/weldknow)
- [Chat with WeldAgent](/weldagent/chat-with-weldagent)
