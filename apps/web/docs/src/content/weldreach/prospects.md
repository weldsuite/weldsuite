---
title: Prospects
description: Add the people you want to email to WeldReach by hand or from a CSV file, a WeldCRM list or a WeldData list, and keep them in lists.
---

A prospect is one person at a company you want to email. **Prospects** holds all of them, checks every address, and groups them in lists you can add to a campaign. {% .lead %}

---

## Add one prospect

1. Open **Prospects** and click **Add prospect**.
2. Enter the **Email address**. Business addresses only: free-mail addresses are skipped.
3. Add **First name**, **Last name**, **Company**, **Job title** and **Time zone** if you have them.
4. Under **Custom fields**, add any extra details you want to use in emails, such as a product or a city. Click **Add field** for each one.
5. Click **Add prospect**.

---

## Import prospects

Click **Import** and choose where the prospects come from.

### From a CSV file

1. Choose **CSV file** and drop the file. The first row must hold the column names; comma, semicolon and tab separated files work.
2. Under **Match the columns**, choose which column holds the email address, and which hold first name, last name, company, job title and time zone. Choose **Do not import** for a column you don't need.
3. Under **Other columns**, tick the columns to keep as custom fields.
4. Check **Before you import**: how many rows are ready, and how many have no valid address, appear twice, or are consumer or role addresses.
5. Under **Save in a list**, choose **A new list**, **An existing list** or **No list**.
6. Click **Import**. The button shows the number of rows.

Importing the same file again is safe: prospects that are already in WeldReach are updated, not duplicated.

### From WeldCRM or WeldData

1. Choose **WeldCRM list** or **WeldData list**.
2. Pick a people list. Only people with an email address are imported.
3. Enter a name for the new list the prospects are saved in.
4. Click **Import**.

A prospect imported from WeldCRM stays linked to the CRM person.

When the import is done, a report shows how many prospects were created, updated and skipped, and why.

---

## Address checks

Every address is checked when it comes in, and again before each email. Use the filter that starts at **All addresses** to show only one result.

| Result | What it means |
| --- | --- |
| **Valid** | A business address that can receive campaign emails |
| **Role address** | A shared mailbox such as `info@` or `sales@`. Left out of campaigns by default. |
| **Consumer** | A free-mail or consumer address such as gmail.com. Skipped, unless WeldSuite enabled consumer recipients for your workspace. |
| **No mail server** | The domain has no mail server, so an email would bounce |
| **Invalid** | Not a working email address |
| **Suppressed** | The address opted out, bounced or was blocked. It is never emailed again. |

---

## Lists

The **Lists** panel next to the table groups your prospects. **All prospects** shows everyone.

- **New list**: create an empty list with a name and an optional description.
- **Add to list**: select prospects in the table and add them to a list.
- **Edit** or **Delete** a list from its menu. Deleting a list keeps the prospects in your table and in any campaign.

Imports create a list for you.

---

## Next steps

- [Campaigns](/weldreach/campaigns)
- [Find leads in WeldData](/welddata/find-leads)
- [WeldReach settings](/weldreach/settings)
