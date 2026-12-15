---
title: WeldObjects
description: Create your own record types, such as machines, vehicles or contracts, with their own fields, and work with them like any other WeldSuite app.
---

WeldObjects lets you track things WeldSuite has no app for. You define a new type of record, such as **Machines**, **Vehicles** or **Contracts**, give it fields, and your team works with it like with any other app. {% .lead %}

{% figure src="/images/help/weldobjects-machines.png" alt="A custom object called Machines in the app rail, with its list of ten machines and their serial number, model, status, location and service dates" caption="An active object such as Machines gets its own icon in the app rail and a list of its records." /%}

---

## What a custom object is

A custom object is a record type you design yourself:

- A **name**, in the plural and the singular, for example "Machines" and "Machine".
- **Fields** that describe each record, such as a serial number, a purchase date, a status or a price.
- Optionally **relationships** with other records, such as the company a machine belongs to.

Each record of the object is one thing you track: one machine, one vehicle, one contract.

---

## Where custom objects show up

Once you activate an object:

- It gets its **own icon in the app rail**, with the name and icon you chose, like an installed app. There is no separate WeldObjects app to open.
- Its sidebar has the list of records and, for people who manage objects, **Object settings**.
- Each record has its own page with its fields and the records linked to it.
- If you switch them on for the object, changes to its records trigger **workflows and webhooks**, and its records show up in **global search**.
- Each object gets its own set of permissions in **Roles & Permissions**.

Objects that are still drafts only show in the object builder.

---

## Who can do what

| Permission | Who has it by default | What it allows |
| --- | --- | --- |
| **Define & manage custom objects** | Owners and admins | Create, change and delete objects, their fields and their relationships. |
| **View**, **Create**, **Edit** records | Members (Viewers: **View** only) | Work with the records of each object. |
| **Delete** records | Owners and admins | Delete records. |
| **See all records** | Owners and admins | See every record, not only your own. |

Without **See all records**, people only see and change the records they own. To let a team share records, open **Settings** → **Roles & Permissions**, pick the role and grant **See all records** for the object.

Managing objects is a powerful permission: deleting an object deletes every record in it. Give it only to people you would trust with workspace settings.

---

## Get started

1. [Create a custom object](/weldobjects/create-an-object): name it, add fields and activate it.
2. [Work with records](/weldobjects/records): add, import, edit and find records.

---

## Next steps

- [Create a custom object](/weldobjects/create-an-object)
- [Work with records](/weldobjects/records)
- [Custom fields and object templates](/settings/custom-fields): to add fields to companies, people and other built-in records instead.
