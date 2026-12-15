---
title: Employees and departments
description: Add employees to WeldHR, link them to their workspace account, keep their personal data, and organise them in departments.
---

The **Employees** page is your staff directory. Each employee has a record with their job, department, manager and status, and a protected section for personal data. {% .lead %}

---

## Before you start

An employee record belongs to a workspace member: the person's WeldSuite account. That link is what lets them use **My HR**. To add someone who isn't in the workspace yet, invite them first in **Settings** → **Team Members**, see [Team and permissions](/settings/team-and-permissions), or invite them from their employee record later.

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

---

## The employee list

The list shows each employee's **Name**, **Job title**, **Department**, **Manager**, **Status** and **Start date**. Search by name or filter by **Department**.

An employee marked **Not in workspace** has no linked account yet, so they can't use My HR. Open the employee to link or invite them.

{% figure src="/images/help/weldhr-employees.png" alt="The Employees list grouped by status, with one onboarding employee marked Not in workspace" caption="The Employees list groups people by status; Yusuf Demir has no linked account yet, so he is marked Not in workspace." /%}

Click an employee to open their record. It has these tabs:

| Tab | What it shows |
| --- | --- |
| **Details** | The record's fields. Click a field to change it. |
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
