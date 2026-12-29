---
title: Legal entities
description: Set up the companies of your workspace once, with their registrations and bank accounts, for WeldBooks and WeldHR to use.
---

A legal entity is one of your companies. WeldBooks and WeldHR both work from the list in **Settings** → **Legal entities**, so you set up each company only once. {% .lead %}

Most workspaces have one legal entity. Add more if you run several companies, for example a holding and an operating company, from one workspace.

---

## Add a legal entity

1. Open **Settings** → **Legal entities** and click **Add legal entity**.
2. Fill in the **Name** you use for the company, and if they differ, its **Legal name** and **Trading name**.
3. Choose the **Legal form**, the **Country of registration** and the **Currency**.
4. Click **Create**.

Your first legal entity becomes the **Default** one. The company details on [Business Settings](/settings/workspace-details#logo-time-zone-and-company-details) are the details of this default entity.

---

## Complete the details

Click a legal entity to open it. It has five tabs.

| Tab | What you set there |
| --- | --- |
| **General** | **Identity** (names, legal form, country, currency and the month the **Fiscal year starts in**), **Address**, **Contact** and **Branding** for documents issued by this entity. |
| **Registrations** | VAT, company and tax registrations, such as a **VAT number**, **Company registration**, **EORI** or **EU One-Stop Shop (OSS) number**. Mark one per type as **Primary for this type**. |
| **Bank accounts** | The entity's bank accounts, with **IBAN** and **BIC** or a routing and account number. Mark one as the **Default account**. |
| **Used by** | Which apps work with this entity, and whether they hold data for it. |
| **Access** | Who may see this entity. See [Restrict access](#restrict-access). |

Click **Save changes** on the **General** tab. Registrations and bank accounts are saved one by one.

Account numbers are stored encrypted and shown masked. **Show number** reveals one, and every time a number is shown, it is logged.

---

## Restrict access

By default, everyone who has WeldBooks or WeldHR sees every legal entity, with their workspace role. To limit one entity to certain people:

1. Open the entity and go to **Access**.
2. Switch on **Restricted**.
3. Click **Add member** for each member who may see it, and choose their **Role in this entity**. **Their workspace role** keeps the role they already have.

When an entity is restricted, only the listed members and the workspace owners see it. Admins who aren't listed don't see it either. Which apps someone can open still follows their workspace role.

If you restrict an entity without being on the list yourself, you lose sight of it; WeldSuite warns you first.

---

## Default, archive and delete

- **Make default** turns another entity into the default.
- **Archive**: the entity can no longer be picked in new records. Existing records keep working, and **Unarchive** brings it back. Use the **Status** filter to see archived entities.
- **Delete** removes the entity with its registrations and bank accounts for good. You can't delete an entity an app still holds data for; archive it instead.

---

## Bookkeeping & payroll {% #entities %}

**Settings** → **Bookkeeping & payroll** appears once WeldBooks or WeldHR is installed. It holds what each app adds on top of a legal entity:

- **Accounting**: the WeldBooks entities, with their bookkeeping settings such as numbering and lock dates. See [WeldBooks](/weldbooks).
- **Payroll employers**: the WeldHR employers that run payroll. See [WeldHR](/weldhr).

Each tab only shows when its app is installed and you may manage it. Company details such as name, address, registrations and bank accounts stay in **Legal entities**.

---

## Next steps

- [Workspace details and branding](/settings/workspace-details)
- [WeldBooks](/weldbooks)
- [WeldHR](/weldhr)
