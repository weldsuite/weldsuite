---
title: Write and format
description: Use styles, fonts, lists, links, pictures and tables, and set up pages, headers, footers and footnotes in WeldDocs.
---

Most formatting is on the toolbar. Everything else is in the menus above it, in the row with the document's name. {% .lead %}

{% figure src="/images/help/welddocs-editor.png" alt="A proposal open in the WeldDocs editor with headings, a bulleted list, a table and a numbered list, below the toolbar and the ruler" caption="The toolbar holds styles, fonts and formatting. The File, Edit, View, Insert, Format, Tools and Help menus are above it, before Editing and Share." /%}

---

## Text

Select text, then use the toolbar:

| Control | What it does |
| --- | --- |
| **Styles** | Applies a paragraph style: **Normal text**, **Title**, **Subtitle**, **Heading 1** to **Heading 6**, **Quote** or **Code** |
| **Font** | Arial, Calibri, Cambria, Comic Sans MS, Courier New, Georgia, Garamond, Helvetica, Tahoma, Times New Roman, Trebuchet MS or Verdana |
| **Font size** | Type a size, or use **Decrease font size** and **Increase font size** |
| **Bold**, **Italic**, **Underline**, **Strikethrough** | The usual text styles |
| **Text colour** and **Highlight colour** | Colours the text or its background. **Reset** and **None** take the colour off |
| **Clear formatting** | Removes the text formatting from the selection |

**Format → Text** also has **Superscript**, **Subscript**, **Small caps** and **All caps**.

Headings you add show up in **View → Show outline**, the **Document outline** beside the page. Click a heading there to go to it.

{% video src="/videos/help/welddocs-write-and-format.mp4" poster="/videos/help/welddocs-write-and-format.jpg" title="How to write a document in WeldDocs" caption="Start a blank document, add a heading, make a word bold, and make a list." /%}

---

## Paragraphs and lists

- **Align** sets left, centre, right or justified alignment.
- **Line and paragraph spacing** sets the line height (**Single**, 1.15, 1.5 or 2) and adds or removes space before and after the paragraph.
- **Checklist**, **Bulleted list** and **Numbered list** start a list. Press Tab or **Increase indent** to move an item one level in.
- **Decrease indent** and **Increase indent** move the paragraph.

With **View → Show ruler** on, drag the markers on the ruler to change the **Left margin**, **Right margin**, **First line indent**, **Left indent** and **Right indent**.

---

## Links

1. Select the text and click **Insert link**, or press Ctrl+K (⌘K on a Mac).
2. Paste a web address, an email address or a phone number, and click **Apply**.

Click a link in the document to **Open link**, **Edit link** or **Remove link**.

---

## Pictures

1. Click **Insert image** on the toolbar, or choose **Insert → Image**.
2. Choose **Upload from computer**, or **By web address** and paste an address that starts with `https://`.
3. Click **Insert**.

Pictures can be PNG, JPEG, GIF, WebP or SVG files of at most 10 MB. Click a picture to drag it, resize it from a corner, or change:

- **Text wrapping**: **In line with text**, **Wrap text**, **Break text**, **Behind text** or **In front of text**.
- **Alt text**: a description for people who use a screen reader.
- **Original size**, or **Delete image**.

---

## Tables

1. Click **Insert table** on the toolbar, or choose **Insert → Table**.
2. Point at the number of rows and columns you want and click.

Put the cursor in a table and right-click, or open **Format → Table**, to:

| Command | What it does |
| --- | --- |
| **Insert row above**, **Insert row below**, **Insert column left**, **Insert column right** | Adds rows and columns |
| **Delete row**, **Delete column**, **Delete table** | Removes them |
| **Merge with the cell to the right**, **Merge with the cell below**, **Unmerge cells** | Joins and splits cells |
| **Distribute columns** | Makes the columns the same width |
| **Repeat first row on every page** | Repeats the header row when the table runs over a page |
| **Cell background colour**, **Vertical alignment**, **Table alignment**, **Table borders** | Styles the cells and the table |

Drag a column's edge to change its width.

---

## Live WeldSuite data

Mention a deal or show a whole list in your document, and it stays up to date by itself.

### Mention a record

1. Choose **Insert → Person, company, deal or task…**.
2. Search for the record. Narrow the search by **Type of record**.
3. Click **Insert** next to it.

The record appears in the text with its name and, when it has one, its status. Both change when the record does. Click it and choose **Open** to open the record, or hold Ctrl (⌘ on a Mac) and click it.

### Show a list, chart or table

| Live data | Shows |
| --- | --- |
| **CRM list** | A list of companies or people from WeldCRM |
| **WeldPanel chart** | A saved insight from WeldPanel |
| **Live table** | A connected table from a WeldSheets spreadsheet, or the records of one of your own objects |

1. Choose **Insert → Live data** and pick what to add.
2. Search for the list, insight or table and click it. For a spreadsheet, pick the spreadsheet first and then one of its connected tables.

Click the live data to scroll through it and open its records. The buttons at its top right refresh it, open the source in a new tab, or choose another source. Drag the bar at the bottom to make it taller or shorter, or click **Delete block** to remove it. Press Escape or click the text when you're done.

It shows the first 50 rows and loads again when the records change. A chart gets new numbers when you open the document or refresh it. You only see the kinds of live data for apps your workspace uses and data you can read. Live data can't go in a header, a footer or a footnote.

{% callout title="Everyone sees the data with their own access" %}
The document stores where the data comes from, not the data itself. Someone who can't see a record sees **Not available** in its place, and someone who can't see a source sees **No access**. A file you download or print is different: it holds [what you see at that moment](/welddocs/import-and-export#live-data-in-a-file).
{% /callout %}

---

## Pages

Open **File → Page setup**:

| Setting | Choices |
| --- | --- |
| **Pages** or **Pageless** | Pageless is one continuous page without page breaks, headers or footers |
| **Orientation** | **Portrait** or **Landscape** |
| **Paper size** | A4, Letter, Legal or A5 |
| **Page colour** | The background of every page |
| **Margins (centimetres)** | **Top**, **Bottom**, **Left** and **Right** |
| **Columns** | The number of text columns |
| **Different first page header and footer** | A separate header and footer for the first page |

**View → Pageless** switches between pages and one long page. To zoom, use **−** and **+** at the right end of the toolbar, or **View → Zoom**; click the percentage to go back to 100%.

### Breaks

**Insert → Break** adds a **Page break** (Ctrl+Enter), a **Column break** (when the page has more than one column), a **Section break (next page)** or a **Section break (continuous)**. A new section can have its own page setup.

### Headers, footers and page numbers

- **Insert → Headers and footers → Header** or **Footer** opens the header or footer of the page you are on. **Different first page** gives the first page its own.
- **Insert → Page number**, **Page count** and **Date** add a field that fills itself in.

### Footnotes and a table of contents

- **Insert → Footnote** adds a numbered note at the bottom of the page.
- **Insert → Table of contents** lists the document's headings. When you change headings, choose **Insert → Update table of contents**.

---

## Find and replace

Choose **Edit → Find and replace** (Ctrl+H, or ⌘F on a Mac). Type in **Find in document**, and optionally **Replace with**. You can turn on **Match case**, **Whole words** and **Regular expression**, step with **Next** and **Previous**, and use **Replace** or **Replace all**.

---

## Word count and shortcuts

- **Tools → Word count** shows the **Pages**, **Words**, **Characters**, **Characters excluding spaces** and **Paragraphs**. With text selected, it counts the selection.
- **Help → Keyboard shortcuts** lists every shortcut. The tooltips on the toolbar show them too.

---

## Next steps

- [Share and collaborate](/welddocs/share-and-collaborate)
- [Import and export](/welddocs/import-and-export)
