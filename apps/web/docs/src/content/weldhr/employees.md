---
title: Employees and departments
description: Add employees to WeldHR, link them to their workspace account, keep their personal data, and organise them in departments.
---

The **Employees** page is your staff directory. Each employee has a record with their job, department, manager and status, and a protected section for personal data. {% .lead %}

---

## Before you start

An employee record belongs to a workspace member: the person's WeldSuite account. That link is what lets them use **My HR**. To add someone who isn't in the workspace yet, invite them first in **Settings** → **Team members**, see [Team and permissions](/settings/team-and-permissions), or invite them from their employee record later.

New employees join the legal entity selected at the top of the WeldHR sidebar. Switch the entity there first to add someone to another one.

---

## Add an employee

1. Go to **Employees** and click **New employee**.
2. Under **Workspace member**, choose the person.
3. Fill in the record:

   | Field | Notes |
   | --- | --- |
   | **First name**, **Last name**, **Preferred name** | The preferred name is shown where it fits. |
   | **Email**, **Phone** | Work contact details. |
   | **Job title** | |
   | **Employment type** | Full-time, Part-time, Contractor, Intern or Temporary. |
   | **Status** | Onboarding, Active, On leave, Offboarding or Left. |
   | **Start date** | |
   | **Department**, **Manager** | The manager is another employee. |
   | **Work locations** | Where this employee may clock in. Leave it empty for any location. |

4. Click **Create employee**.

{% video src="/videos/help/weldhr-employees.mp4" poster="/videos/help/weldhr-employees.jpg" title="How to add an employee in WeldHR" caption="Click New employee, choose a workspace member, fill in the job, department and manager, and click Create employee." /%}

---

## The employee list

The list shows each employee's **Name**, **Job title**, **Department**, **Manager**, **Status** and **Start date**. Search by name or filter by **Department** or by one of your [custom fields](#custom-fields).

- **Columns** adds your custom fields to the list. Everyone picks their own columns.
- **Export** downloads the employees you see as a CSV file for Excel or another spreadsheet, custom fields included. A search or filter applies to the file too.

An employee marked **Not in workspace** has no linked account yet, so they can't use My HR. Open the employee to link or invite them.

{% figure src="/images/help/weldhr-employees.png" alt="The Employees list grouped by status, with one onboarding employee marked Not in workspace" caption="The Employees list groups people by status; Yusuf Demir has no linked account yet, so he is marked Not in workspace. The Shirt size column is a custom field." /%}

Click an employee to open their record. It has these tabs:

| Tab | What it shows |
| --- | --- |
| **Details** | The record's fields and your custom fields. Click a field to change it. |
| **Direct reports** | The employees who have this person as their manager. |
| **Personal** | Personal data, for people allowed to see it. |
| **Attendance** | Their clock-in records. |
| **Leave** | Their leave requests. |
| **Payroll** | Their payroll setup and payslips, for people with payroll access. See [Set up and run payroll](/weldhr/payroll#payroll-employees). |

The record's menu has **Edit**, to change all fields at once, and **Delete**. Deleting removes the HR record only; the person's workspace account stays. This can't be undone. For someone who leaves, set **Status** to **Left** instead, so their history is kept.

---

## Link a workspace account

When an employee shows **Not in workspace**, open their record. Under the workspace account:

- **Link team member** connects the record to an existing member of the workspace. When a member with the same email exists, the button reads **Link matching member** and that member is already chosen.
- **Invite to workspace** sends an invitation. Under **Invite as**, choose:
  - **Employee**: uses a seat, and gives access to My HR and WeldChat only.
  - **Team member**: uses a seat, and gives access to the apps their role allows.

  Click **Send invitation**. The record is linked automatically once they accept.

---

## Personal data

The **Personal** tab holds the data that needs extra care: date of birth, national ID, tax ID, address, personal email and phone, emergency contact, bank account and salary.

1. Open the employee and go to **Personal**.
2. Click **Show personal data**.
3. Click **Edit** to change it, then save.

Personal data is encrypted at rest, and every view is logged. Only people whose role has the personal data permission see this tab; by default those are owners and admins.

{% callout title="Payroll keeps its own details" %}
Payroll uses its own payment details (BSN or SSN, bank account, home address), kept on the employee's **Payroll** tab. See [Set up and run payroll](/weldhr/payroll#payroll-employees).
{% /callout %}

---

## Custom fields

Add the fields your team needs to every employee record, such as a shirt size, a locker number or a parking permit. You need permission to manage employees.

1. Go to **Settings → Apps → WeldHR** and open the **Custom fields** tab.
2. Click **Add field**.
3. Enter the **Name** and choose the **Type**: text, long text, number, date, dropdown (one or several answers), checkbox, file, person, email address, phone number, link, amount or rating. The type can't be changed later.
4. For a dropdown, type the options. Press Enter to add the next one.
5. Optionally, fill in:
   - **Section**: fields with the same section are shown together on the employee record.
   - **Help text**: shown under the field for whoever fills it in.
   - **Required**: once filled in, the field can be changed but not emptied.
6. Under **Who can see and edit it**, choose what each group may do. HR can always see and edit every field. A new field is for HR only until you change this.

   | Group | Who that is |
   | --- | --- |
   | **Their manager** | The employee's own manager, if they can open employee records. |
   | **The employee, in My HR** | The employee themselves, for their own record. |
   | **Others with access to employee records** | Everyone else who can open employee records. |

7. Click **Save**.

{% figure src="/images/help/weldhr-custom-fields.png" alt="The Custom fields tab of the WeldHR settings, listing the fields with their type and who can see them" caption="Settings → Apps → WeldHR → Custom fields lists your fields, with their type and who can see and edit them." /%}

Drag a field by its handle to change the order on the employee record.

{% callout title="Not for personal data" %}
Custom fields aren't encrypted. Keep ID numbers and bank details on the **Personal** tab, and don't record medical information in a custom field.
{% /callout %}

### Archive or delete a field

- **Archive** hides the field everywhere and keeps what is in it. Archived fields are listed under the others, where **Restore** puts them back.
- **Delete** erases the field with everything employees have in it, files included. WeldHR first shows how many employees have something in the field, and offers to archive it instead. Deleting can't be undone.

---

## Departments

Departments organise the directory. Each one can have a parent department and a head, so you can build your organisation's structure.

1. Go to **Settings → Apps → WeldHR** and open the **Departments** tab.
2. Click **Add department**.
3. Enter the **Name** and, optionally, a **Description**, a **Parent department**, the **Head of department** and a **Colour**.
4. Save.

When you delete a department, its employees lose the department link, and its sub-departments move up to its parent, or become top-level departments.

---

## Next steps

- [Attendance and shifts](/weldhr/attendance)
- [Leave and sick reports](/weldhr/leave-and-absence)
- [My HR](/weldhr/my-hr)
