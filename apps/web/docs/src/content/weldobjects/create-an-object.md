---
title: Create a custom object
description: Name a new record type, add its fields, connect it to other records and activate it so your team can use it.
---

You build a custom object in the object builder: name it, add fields, optionally connect it to other records, then activate it. {% .lead %}

You need the **Define & manage custom objects** permission, which owners and admins have.

---

## Open the object builder

The list of custom objects is at [app.weldsuite.eu/settings/custom-objects](https://app.weldsuite.eu/settings/custom-objects). It isn't in the Settings sidebar, so open it by its address. For an object that is already active, you can also click **Object settings** in its sidebar.

The list shows each object with its status (**Draft**, **Active** or **Disabled**) and how many fields and records it has.

---

## Step 1: Name the object

1. Click **New object**.
2. Fill in:
   - **Plural name**, for example "Machines". This is the name in the app rail and the list.
   - **Singular name**, for example "Machine". Buttons such as **New Machine** use it.
   - **Identifier**: a short name used in the object's address, for example `machine`. WeldSuite suggests one from the name. It can't be changed later.
   - **Description**: optional, shown above the list of records.
3. Click **Create object**.

The object starts as a **Draft**. Nobody sees it in the app rail until you activate it.

---

## Step 2: Add fields

1. On the **Fields** tab, click **Add field**.
2. Enter a **Name**, a **Slug** and a **Field Type**, and switch on **Required** if every record needs a value. Optionally add a **Description** and a **Group**; fields with the same group are shown together on the record page.
3. Click **Create Field**.

Repeat for each field. These field types work in custom objects:

| Type | Use it for |
| --- | --- |
| **Text**, **Textarea** | Names, serial numbers, notes. |
| **Number**, **Currency** | Quantities and amounts. |
| **Date** | Purchase dates, expiry dates. |
| **Boolean** | Yes or no, such as "In warranty". |
| **Single Select**, **Multi Select** | A status or categories from a fixed list. |
| **Email**, **URL**, **Phone** | Contact details and links. |
| **Rating** | A score. |

To change a field, click **Edit** next to it. Deleting a field removes its values from every record.

{% figure src="/images/help/weldobjects-builder.png" alt="The object builder for Machines, a draft with seven fields on the Fields tab and an Activate button" caption="The Fields tab of a draft object lists its fields, each with Edit and delete next to it." /%}

### Choose the title field

Every record needs a name in lists and search. On the **Settings** tab, pick the **Title field**: a **Text**, **Email**, **URL** or **Phone** field, for example "Serial number". With **Automatic**, WeldSuite picks one for you.

---

## Step 3: Connect it to other records (optional)

A relationship links the object to another type of record, so related records show on both sides.

1. Open the **Relationships** tab and click **Add relationship**.
2. Under **Related to**, choose a record type: **Company**, **Person**, **Lead**, **Deal**, **Quote**, **Ticket**, **Conversation**, **Project**, **Task**, **Product**, **Order**, **Invoice**, or another custom object.
3. Choose the **Relationship type**, for example **Each Machine belongs to one Company** or **Many Machines to many Projects**.
4. Name the panels: **Panel name here** is shown on this object's records, **Panel name there** on the related record.
5. Choose what happens **When the related record is deleted**: **Just remove the link**, **Delete the linked … too**, or **Prevent deletion while links exist**.
6. Click **Create relationship**.

---

## Step 4: Activate the object

Click **Activate** at the top of the page. You need at least one field first.

The object now appears in the app rail for everyone who may view it. Give roles access to it in **Settings** → **Roles & Permissions**. See [Who can do what](/weldobjects#who-can-do-what).

---

## Object settings

On the **Settings** tab you can change:

- **General**: the **Singular name**, **Plural name** and **Description**, the **Icon** and the **Title field**. For the icon, enter the name of an icon from the Lucide icon set, for example `Box`, `Wrench` or `Truck`.
- **Integrations**: choose what the object plugs into.
  - **Workflows & webhooks**: changes to records publish events, so [WeldConnect](/weldconnect) workflows and [webhooks](/settings/webhooks) can react to them.
  - **Global search**: records show up in search results.

The **Identifier** can't be changed: changing it would break existing records, saved layouts and permissions.

---

## Disable or delete an object

- **Disable** hides the object from the app rail and stops people from opening its records. Nothing is deleted. Click **Activate** to bring it back.
- To delete an object, go to **Danger zone** on the **Settings** tab and click the **Delete** button with your object's name. WeldSuite shows how many records, fields and relationships will be removed. Click **Delete everything** to confirm. This can't be undone. If a relationship is set to **Prevent deletion while links exist**, remove those links or change the rule first.

---

## Next steps

- [Work with records](/weldobjects/records)
- [WeldObjects overview](/weldobjects)
- [Team and permissions](/settings/team-and-permissions)
