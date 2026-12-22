---
title: Lists, enrichment and CRM
description: Keep WeldData leads in lists, find a work email or phone number for each lead, and move them to WeldCRM.
---

A WeldData list is your shortlist. Add columns that look up emails and phone numbers, check the results, and move the leads you want to WeldCRM. {% .lead %}

---

## Create a list

1. In the WeldData sidebar, click **New list** next to **Lists**.
2. Enter a name, such as Q3 prospects.
3. Choose whether the list holds **People** or **Companies**, and pick a color and an icon.
4. Click **New list**.

You can also create a list while saving leads from **Find Leads**. To rename a list, change its color or icon, or delete it, open its menu in the sidebar. Leads you already moved to WeldCRM stay there when you delete the list.

---

## Work a list

Click a list in the sidebar to open it. The **Status** column shows whether each lead is **Converted** (already in WeldCRM) or **Not converted**.

Right-click a lead for its actions:

- **Convert to CRM**, or **View in CRM** once it is converted.
- **Add to CRM list**.
- **Run enrichment (this row)**, when the list has enrichment columns.
- **Remove**: take the lead out of the list.

---

## Find emails and phone numbers

Enrichment columns fill in missing details for every lead in a list.

1. Open the list and click **+** at the end of the column headers.
2. Choose **Create new attribute**. **Add enrichment column** opens.
3. Enter a **Column name**, such as Work email.
4. Choose the **Action**:
   - **Email finder**: looks up a verified work email from the lead's name and company domain.
   - **Phone finder**: reads the company's own website and picks up a business phone number listed there. It never guesses a number and doesn't search the web. The lead needs a company domain.
5. Click **Create column**.

To fill the column, open the column header menu and choose **Run column…**. Pick **Skip already enriched** to fill only empty cells, or **Run all cells** to look everything up again.

Each cell shows its progress: **Queued**, **Running**, the result, **Nothing found** or **Failed**. An empty phone finder cell says why: **No company domain** or **No number on the website**. Click a result to see it in full and copy it. Use **Edit** or **Delete** in the column header menu to change or remove the column.

These columns don't use your workspace's AI credits.

---

## Move leads to WeldCRM

1. Tick the leads you want.
2. Click **Move to CRM**.

Each lead becomes a person or company in WeldCRM. A person's company is created and linked too. Leads that are already in WeldCRM are skipped.

To put leads in one of your WeldCRM lists instead, click **Add to CRM list**. The dialog only shows CRM lists of the same kind (people or companies). Type a name to create a new CRM list on the spot.

---

## Next steps

- [Find and save leads](/welddata/find-leads)
- [Lists, filters and views in WeldCRM](/weldcrm/lists-and-views)
- [Import prospects into WeldReach](/weldreach/prospects)
