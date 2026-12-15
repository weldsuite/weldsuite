---
title: Work with records
description: Add, import, edit, find and delete the records of a custom object, and see the records linked to them.
---

Once a custom object is active, it has its own icon in the app rail. Click it to open the list of its records. {% .lead %}

The examples on this page use an object called **Machines**. Your workspace uses the names you gave your objects.

---

## The record list

The list shows one row per record, with a column for each field. The first column is the record's name, taken from the object's title field.

- Click a row to open the record's page.
- Search, sort and choose which columns to show from the toolbar above the list. Your column layout is saved for you.
- Edit a value straight in the list: click the cell and type.
- Select rows to act on several records at once.
- Export the list to a file from the toolbar.

You see the records you own. Owners, admins and people whose role has **See all records** for the object see every record. See [Who can do what](/weldobjects#who-can-do-what).

If the object has no fields yet, the list says **No fields yet**. Someone who manages objects can click **Add fields** to set them up.

---

## Add a record

1. Click **New Machine** (the button uses your object's singular name).
2. Fill in the fields. Fields marked as required must have a value.
3. Click **Save**.

---

## Import records

To add many records at once from a spreadsheet:

1. Open **Import** from the toolbar above the list.
2. Optionally click **Download template** for a CSV or Excel file with the right columns.
3. Drop your CSV or Excel file (.csv or .xlsx) in the dialog, or click to browse. A file can have up to 50,000 rows.
4. Under **Match your columns**, match each file column to a field, or skip it.
5. Click the **Import** button with the number of rows.

Every row becomes a new record. For select fields, a cell can hold the option's label or its value. When the import is done, WeldSuite shows how many records were created and which rows failed, and why.

You need permission to create records of the object to import.

---

## Open and edit a record

Click a record in the list to open its page. The fields are shown in their groups, under **Details** for fields without a group.

{% figure src="/images/help/weldobjects-record.png" alt="The page of the Laser cutter record, with its fields in two groups and panels for its supplier, projects and service tickets" caption="A record page shows its fields in their groups, with a panel for each relationship next to them." /%}

- **Edit** opens the record's fields in a form. Change them and click **Save**.
- **Delete** removes the record after you confirm. This can't be undone.

If a relationship is set to **Prevent deletion while links exist**, you can only delete the record after removing those links.

---

## Linked records

If the object has [relationships](/weldobjects/create-an-object#step-3-connect-it-to-other-records-optional), the record page shows a panel for each one, with the name you gave it, for example **Owner** for the company a machine belongs to.

- Click a linked record to open it.
- Click **Unlink** next to it to remove the link. The other record itself is not deleted.

A panel says **Nothing linked yet** when there are no links. In WeldDesk, records of an asset object can be linked to a conversation from the conversation's side panel.

---

## Next steps

- [Create a custom object](/weldobjects/create-an-object)
- [WeldObjects overview](/weldobjects)
- [WeldConnect](/weldconnect)
