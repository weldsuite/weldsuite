---
title: Import contacts
description: Import subscribers from a CSV file with a statement of how they gave consent, match the columns, and read the result.
screenshots_todo:
  - file: weldbound-import.png
    shows: New import with a file chosen, the matched columns and the Consent step
---

Bring in subscribers from a CSV file, together with a statement of how they agreed to receive your email. {% .lead %}

{% callout type="warning" title="Only people who agreed" %}
Only import people who agreed to receive email from you. Bought, rented or scraped lists are not allowed. People who never signed up mark your email as spam, and complaints lower the sending level of your whole workspace.
{% /callout %}

---

## Prepare the file

- A `.csv` or `.txt` file of at most 25 MB, separated by commas, semicolons or tabs.
- The first line holds the column names.
- One row per person, with at least an email address. A first name, a last name and tags are optional. Put several tags in one cell with a semicolon between them.

The file is read in your browser. Only the rows you import are sent to WeldSuite.

---

## Import a file

1. Open **Imports** and click **New import**.
2. **1. Choose a file**: drop the file on the page, or click to choose it. WeldBound shows how many rows and columns it found.
3. **2. Match the columns**: choose the column that holds the **Email address**, and the ones for **First name**, **Last name** and **Tags** if you have them. Columns with common names, such as `email` or `first name`, are matched for you. Set a column to **Do not import** to leave it out. The first rows of the file are shown so you can check the match.
4. **3. Topics and list**: choose the **Topics** these people are subscribed to. To also add them to a WeldCRM list, choose it under **Add to a CRM list**.
5. **4. Consent**: under **How did these people give consent?**, describe where the addresses come from and how the people agreed. Be specific, for example "Customers who ticked the newsletter box at checkout between January and June 2026." Fill in **Consent collected on** if you know the date.
6. Check the summary: **Rows ready to import**, and **Rows left out** with the reason for each: no email address, not a valid email address, or repeated in the file.
7. Click **Start import**.

The rows are sent in batches of 1,000, and the page shows the progress. Keep it open until the import has finished.

---

## What happens to the rows

- **New contacts**: addresses WeldBound did not know become new contacts. They exist only in WeldBound until someone adds them to WeldCRM.
- **Existing contacts updated**: addresses that already belong to a person are linked to that person.
- Imported people are **Subscribed** straight away, with the source **Import**. They do not receive a confirmation email. Your consent statement is kept with the import and in the consent log of every contact.
- **Skipped**: addresses on the suppression list are never imported.
- **Rows with errors**: rows WeldBound could not use, with their line number and the reason.

If the import stops halfway, the rows that were already imported stay in WeldBound. Start a new import with the remaining rows.

---

## Earlier imports

**Imports** lists every import with its status (**Not finished**, **Completed** or **Failed**) and its counts. Open an import to see its topics, its CRM list, the consent statement, when it ran and the rows with errors.

---

## Next steps

- [Contacts and consent](/weldbound/contacts-and-consent)
- [Send a campaign](/weldbound/campaigns)
