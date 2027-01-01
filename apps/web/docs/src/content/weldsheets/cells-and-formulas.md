---
title: Cells and formulas
description: Enter data and formulas in WeldSheets, format numbers and cells, and manage sheets, rows and columns.
---

Type in a cell, start a formula with `=`, and use the toolbar to format what you see. {% .lead %}

---

## Enter data

- Click a cell and type. Press Enter to go down, Tab to go right.
- Double-click a cell, or press F2, to change what is in it.
- Press Delete to clear the selected cells.
- Ctrl+; (⌘; on a Mac) types today's date, Ctrl+Shift+; the time.
- Dates are read the way your language writes them. In English, the way your workspace's country does: `5-1-2027` is 5 January in the Netherlands and May 1 in the United States.
- Amounts with a currency sign can have a comma or a point for the cents: `€ 184,50` and `€ 184.50` are the same number.

### Fill a series

Drag the small square at the corner of the selection, the fill handle, over the cells to fill. Numbers and dates continue the series: 1, 2, 3 becomes 4, 5, 6, and dates step by day or by month. Hold Ctrl while you drag to switch between filling a series and copying the cells. Ctrl+D fills the selection down from its first row, Ctrl+R fills it to the right.

### Copy and paste

Copy, cut and paste work with the usual shortcuts and from the right-click menu. **Paste special → Paste values only** pastes the results without formulas or formatting.

If your browser blocks the clipboard for the menu, the message tells you which shortcut to use instead.

---

## Formulas

1. Select a cell and type `=`.
2. Start typing a function name. The **Formula suggestions** list shows matching functions and named ranges, each with a short description. Press Tab or click to pick one.
3. While you type the arguments, a hint shows what each one is.
4. Click or drag over cells to add their reference, or type it: `A1`, `A1:B10`, or `Sheet2!C3` for another sheet. For cells on another sheet you can also click its tab and then the cells; the formula stays open.
5. Press Enter.

{% video src="/videos/help/weldsheets-cells-and-formulas.mp4" poster="/videos/help/weldsheets-cells-and-formulas.jpg" title="How to add up numbers in WeldSheets" caption="Enter amounts, add them up with SUM, and show them as money." /%}

The formula bar shows the formula of the selected cell. Click it to read a long formula in full. Missing closing brackets are added for you.

{% figure src="/images/help/weldsheets-editor.png" alt="An event budget in WeldSheets with prices formatted as euros and a SUM formula open in the total cell, its range outlined in the Total column" caption="The total cell holds =SUM(E2:E9). While you edit it, the formula bar shows it and the range it adds up is outlined on the grid." /%}

The **Functions** button on the toolbar adds `SUM`, `AVERAGE`, `COUNT`, `MAX` or `MIN`. With several cells selected, the result goes in the cell below them, or to the right of a row. With one cell selected, the formula is started for you to finish.

In some languages, such as Dutch, the arguments of a function are separated by a semicolon instead of a comma: `=SUM(A1;A2)`.

### Functions

WeldSheets has nearly 300 functions, with the same names as in Excel and Google Sheets:

| Family | Examples |
| --- | --- |
| Maths | `SUM`, `SUMIFS`, `SUMPRODUCT`, `ROUND`, `SUBTOTAL`, `AGGREGATE`, `RANDBETWEEN` |
| Statistics | `AVERAGE`, `COUNTIFS`, `MEDIAN`, `STDEV`, `LARGE`, `TREND`, `FREQUENCY` |
| Logic | `IF`, `IFS`, `IFERROR`, `SWITCH`, `AND`, `OR` |
| Text | `CONCAT`, `TEXTJOIN`, `TEXT`, `SPLIT`, `TEXTBEFORE`, `TEXTAFTER`, `REGEXMATCH` |
| Date and time | `TODAY`, `EDATE`, `EOMONTH`, `DATEDIF`, `NETWORKDAYS`, `WORKDAY`, `WEEKNUM` |
| Lookup and reference | `VLOOKUP`, `XLOOKUP`, `INDEX`, `MATCH`, `INDIRECT`, `OFFSET` |
| Arrays | `FILTER`, `SORT`, `UNIQUE`, `SEQUENCE`, `VSTACK`, `TAKE`, `TOCOL` |
| Finance | `PMT`, `FV`, `PV`, `RATE`, `NPV`, `IRR`, `XIRR` |
| Information | `ISBLANK`, `ISNUMBER`, `TYPE`, `SHEET` |

A formula that returns several values, such as `FILTER` or `UNIQUE`, spills into the cells below and to the right.

### Errors

A cell with a problem shows an error such as `#DIV/0!`, `#REF!` or `#NAME?`. Point at the cell to see what went wrong, for example "This formula divides by zero or by an empty cell".

### Go to a cell

Type a reference such as `B7`, `A1:C9` or `Sheet2!D4`, or the name of a named range, in the **Cell reference** box at the left of the formula bar and press Enter.

---

## Format numbers

| Button | What it does |
| --- | --- |
| **Format as currency** | Shows the number as money |
| **Format as percent** | Shows `0.25` as 25% |
| **Decrease decimal places**, **Increase decimal places** | Rounds what you see, not the value |
| **More formats** | **Automatic**, **Plain text**, **Number**, **Percent**, **Scientific**, **Accounting**, **Currency**, **Date**, **Time**, **Date time** or **Duration** |

A number without a format of its own shows fewer decimals when its column is narrow; the value stays the same. A number that still doesn't fit shows as `###`: make the column wider.

---

## Style cells

- **Font size**, **Bold**, **Italic**, **Underline** and **Strikethrough**.
- **Text colour** and **Fill colour**. **Reset** takes the colour off.
- **Borders**: **All borders**, **Outer borders**, **Inner borders**, a single side, or **Clear borders**.
- **Merge cells** joins the selected cells into one. Only the value in the top-left cell is kept, so WeldSheets asks first when other cells hold values. Click it again to split them.
- **Horizontal align** (**Left**, **Center**, **Right**) and **Vertical align** (**Top**, **Middle**, **Bottom**).
- **Text wrapping**: **Overflow** into the next cell, **Wrap** onto more lines, or **Clip** at the cell's edge.
- **Clear formatting** removes the styling and keeps the values.

---

## Rows and columns

Right-click the selected cells for:

| Command | What it does |
| --- | --- |
| **Insert** | Rows above or below, columns left or right. Select several first to insert as many |
| **Delete** | The selected rows or columns |
| **Row options**, **Column options** | Shown when whole rows or columns are selected (click their headers): **Hide row** or **Hide column**, **Unhide**, **Reset row height** or **Reset column width**, and **Fit row height to data** or **Fit column width to data** |
| **Clear contents** | Empties the cells |

Drag the edge of a row or column header to resize it. At the bottom of the sheet, **Add** puts more rows at the bottom: 1,000 unless you type another number.

### Freeze rows and columns

**Freeze** keeps rows at the top or columns at the left in view while you scroll: **1 row**, **2 rows**, or **Up to row** and **Up to column** for the selected cell. **No rows** and **No columns** unfreeze them.

---

## Sheets

The tabs at the bottom are the sheets of the spreadsheet. Click **Add sheet** for a new one. Double-click a tab to rename it. Right-click a tab to **Rename**, **Duplicate**, **Delete**, **Move left**, **Move right** or **Change colour**. A spreadsheet always keeps at least one sheet. Sheet names must be unique and may not contain `\ / ? * [ ] :`.

---

## Find and replace

Press Ctrl+F (⌘F on a Mac) to find, or Ctrl+H to find and replace. Under **Search options** you can turn on **Match case**, **Match entire cell contents**, **Also search within formulas** and **Search all sheets**. Use **Replace** for one match or **Replace all**.

---

## Next steps

- [Sort, filter and analyse](/weldsheets/analyze-data)
- [Share and collaborate](/weldsheets/share-and-collaborate)
