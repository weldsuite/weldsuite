---
title: Sort, filter and analyse
description: Filter and sort data in WeldSheets, colour cells by their values, add dropdowns, and build charts, pivot tables and live tables of WeldSuite records.
---

The data buttons on the toolbar work on the selected cells, or on the block of data around the selected cell. {% .lead %}

---

## Filter

1. Select a cell in your data and click **Create a filter** on the toolbar.
2. Each column of the header row gets a filter button. Click one to open its menu.
3. Choose how to filter the column:
   - **Filter by values**: tick the values to show. **Select all** ticks or unticks them all; **(Blanks)** stands for empty cells. Use **Search** when the list is long: **Select all** then changes only the values it finds.
   - **Filter by condition**: for example **Text contains**, **Greater than**, **Is between**, **Is empty**, or **Custom formula is**.
4. Click **OK**.

The filter is part of the sheet, so everyone in the spreadsheet sees the same rows. While it is on, copying, pasting, filling, formatting and deleting leave the hidden rows alone. Click **Remove filter** on the toolbar to show all rows again.

---

## Sort

- **Sort → Sort A → Z** or **Sort Z → A** sorts the data around the selected cell by that cell's column. A first row that holds titles stays on top. The filter menu of a column has the same two commands.
- **Sort → Sort range…** opens **Sort range**: set the **Range**, check **Data has a header row** (it is ticked when the first row looks like titles), choose **Sort by** a column, and **Add another sort column** for a tie-breaker. Click **Sort**.

A row with totals under the data, such as `=SUM(E2:E9)`, stays at the bottom. A range with merged cells can't be sorted.

---

## Conditional formatting

Click **Conditional formatting** on the toolbar, or right-click the cells. The panel lists the sheet's rules. Click **Add rule**:

1. Check **Apply to range**, for example `A1:B10`.
2. Choose the kind of rule:
   - **Single colour**: under **Format cells if…**, pick a condition such as **Greater than** or **Text contains** and its value, then a **Formatting style**: bold, italic, underline, strikethrough, **Text colour** and **Fill colour**.
   - **Colour scale**: cells get a colour between a **Minpoint** and a **Maxpoint**, optionally through a **Midpoint**. Each point is a **Min value**, **Max value**, **Number**, **Percent** or **Percentile**, with its own colour.
3. Click **Done**.

When rules overlap, the higher one wins. Use **Move up** and **Move down** to change the order, and **Remove rule** to delete one.

---

## Dropdowns, checkboxes and other rules

Click **Data validation** on the toolbar, or right-click the cells, then **Add rule**:

| Criteria | What people can enter |
| --- | --- |
| **Dropdown** | One of the items you type under **Items, one per line** |
| **Dropdown (from a range)** | One of the values in a range, for example `Lists!A1:A20` |
| **Checkbox** | A tick box |
| **Condition** | A value that meets a condition, such as a number between two values |

Choose **Show a dropdown arrow in the cell** for a dropdown, and what happens **If the data is invalid**: **Show a warning** (the cell is marked) or **Reject the input**. **Help text (optional)** is the message people see when their input is rejected.

---

## Charts

1. Select the data, with its titles in the first row or column.
2. Click **Insert chart** on the toolbar, or right-click and choose **Insert chart**.

A column chart is placed on the sheet, or a line chart when the data runs over dates. Columns with only text or dates are left out, except the first one, which labels the chart. Drag the chart to move it and drag its corners to resize it.

Double-click the chart, or right-click it and choose **Edit chart**, to open the **Chart editor**:

| Setting | Choices |
| --- | --- |
| **Chart type** | **Column**, **Stacked column**, **100% stacked column**, **Bar**, **Stacked bar**, **100% stacked bar**, **Line**, **Area**, **Stacked area**, **100% stacked area**, **Pie**, **Doughnut** or **Scatter** |
| **Data range** | The cells the chart shows. **Switch rows and columns** swaps series and categories |
| Headers and labels | Use the first row as headers, and the first column as labels |
| **Series** | The colour of each series, or **Automatic** |
| **Chart title**, **Horizontal axis title**, **Vertical axis title** | The texts on the chart. A pie or doughnut without a title shows the name of its column |
| **Legend** | **Bottom**, **Top**, **Right** or **None** |

The chart follows the data: change a value and the chart changes with it. Right-click a chart and choose **Delete chart** to remove it.

---

## Pivot tables

A pivot table summarises a list, for example revenue per region and per month.

1. Select a cell in your data. The first row must hold the column names.
2. Click **Create pivot table** on the toolbar, or right-click and choose it.
3. Check the **Data range**, choose **Insert to** **New sheet** or **Existing sheet** (with a cell such as `Sheet1!F1`), and click **Create**.

Select a cell in the pivot table to open the **Pivot table editor**:

- Under **Rows** and **Columns**, click **Add** to group by a column. Sort each group **Ascending** or **Descending**, and choose **Show totals**.
- Under **Values**, add the columns to summarise and pick how under **Summarise by**: **SUM**, **COUNTA**, **COUNT**, **AVERAGE**, **MIN**, **MAX**, **COUNTUNIQUE** or **MEDIAN**.
- Under **Filters**, add a column and choose which of its values to include.

The pivot table updates when the data it summarises changes. You can't type over its results: change them in the editor. To remove a pivot table, select its top-left cell and press Delete.

---

## WeldSuite data

List records from WeldSuite in a sheet. The table stays up to date each time it refreshes.

1. Click **WeldSuite data** in the header, then **Add table**.
2. Under **Records**, choose what to list: companies, people, leads, opportunities, quotes, tickets, projects, tasks, products, orders, invoices or form responses. For form responses, also **Pick a form**. You only see the kinds of records you can read.
3. Under **Columns**, pick the fields, rename their titles, and put them in order.
4. Add **Filters**, such as status **Is** Open, choose the **Order**, and set **At most** how many records to list.
5. Under **Refresh**, choose **By hand**, **Every hour** or **Every day**.
6. Click **Add table**. The table goes on a new tab.

The panel lists the sheet's connected tables with how many records each has and when it was last refreshed. Find one with the search box or **Filter**. Click a table to see where it is in the sheet and who connected it, and to change what it lists. Its menu has **Refresh now**, **Edit**, **Select the table** and **Disconnect**. Disconnecting leaves the records in the sheet as plain values that no longer refresh.

{% callout title="Whose access counts" %}
A connected table lists only what the person who connected it can see, even when others open the sheet. If that person loses access, the table says so; edit it to list the records with your own access.
{% /callout %}

---

## Next steps

- [Share and collaborate](/weldsheets/share-and-collaborate)
- [Cells and formulas](/weldsheets/cells-and-formulas)
