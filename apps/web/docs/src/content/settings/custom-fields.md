---
title: Custom fields and object templates
description: Add your own fields to companies, people, deals, tasks and more, and choose which fields show when someone creates a company or person.
---

Custom fields store the extra information your business needs, such as a company's size or a deal's source. Object templates decide which fields a create form shows. {% .lead %}

Both are set up for the whole workspace by owners and admins. To track something that isn't a company, person or other built-in record at all, create a [custom object](/weldobjects) instead.

---

## Which records can have custom fields

| Record | App |
| --- | --- |
| **Companies**, **People**, **Deals** | WeldCRM |
| **Conversations** | WeldDesk. Workflows can fill these fields in. |
| **Tasks**, **Projects** | WeldFlow. Task fields show in the task panel's details. |

Custom fields appear in the forms and detail views of those records, next to the built-in fields.

Employees have custom fields too. The HR team adds those in WeldHR's own settings, where they also choose who can see each field. See [Custom fields of employees](/weldhr/employees#custom-fields).

---

## Add a custom field

1. Open **Settings** → **Custom Fields**.
2. Under **Show the fields of**, pick the record type, for example **Companies**.
3. Click **Add Field**.
4. Fill in:
   - **Name**: the label people see, for example "Company Size".
   - **Slug**: the field's internal name, in lowercase letters, digits and underscores, for example `company_size`. It can't be changed later, and must be unique for this record type.
   - **Field Type**: see the table below.
   - Optionally a **Description** and a **Group**, to keep related fields together.
   - **Required**, if every record must have a value.
5. Click **Create Field**.

### Field types

| Type | Stores |
| --- | --- |
| **Text**, **Textarea** | A short or a long text. |
| **Number**, **Currency** | A number, with an optional **Min**, **Max** and **Step**. Currency fields also take a **Currency Code** such as EUR. |
| **Date** | A date. |
| **Boolean** | Yes or no. |
| **Single Select**, **Multi Select** | One or more choices from a list. Click **Add Option** for each choice, with a **Label**, a **Value** and a **Color**. |
| **URL**, **Email**, **Phone** | A link, an email address or a phone number. |
| **Rating** | A score up to the **Max Rating**. |
| **File Attachment** | A file. |
| **User Reference** | A member of the workspace. |
| **Entity Reference** | Another record, of the **Target Entity Type** you choose. |

---

## Change or delete fields

- Click a field to edit it. Everything except the slug can change.
- **Duplicate** makes a copy to start a similar field from.
- To delete fields, tick them and click the **Delete** button, which shows how many you selected. The values stored in those fields are removed from every record. This can't be undone.

---

## Object templates

An object template is a set of fields for the create form of a company or a person. Use templates when different teams create different kinds of records, for example a short form for leads from events and a long one for key accounts.

1. Open **Settings** → **Object Templates** and pick **Companies** or **People**.
2. Click **New Template**.
3. Fill in the **Name**, a **Slug** (it can't be changed later) and, optionally, a **Description** of when to use the template.
4. Under **Fields**, tick the fields the form shows. They are grouped as **Identity**, **Contact**, **Profile**, **Work** and **Custom**. Fields marked **Required** are always included.
5. Click **Create Template**.

When someone adds a company or a person in WeldCRM, they choose a template and get its fields. To change or remove a template, open the menu on its row and choose **Edit** or **Delete**.

---

## Next steps

- [Custom objects](/weldobjects)
- [WeldCRM](/weldcrm)
- [Settings overview](/settings)
