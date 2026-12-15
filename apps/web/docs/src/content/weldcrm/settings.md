---
title: WeldCRM settings
description: Set up customer statuses, automatic adding of people and task scheduling for WeldCRM.
---

WeldCRM's settings are in **Settings → Apps → WeldCRM**. They have three tabs: **Customer statuses**, **Auto-add** and **Tasks**. {% .lead %}

---

## Customer statuses

Every company and person has a status. WeldCRM comes with five built-in statuses that cannot be changed: Prospect, Active, Inactive, Churned and Blacklisted. Add your own for the stages your customers go through.

1. Click **Add status**.
2. Enter a **Name**, such as On hold.
3. Check the **Slug**: a short code made of lowercase letters, numbers and underscores, such as `on_hold`. It must not be used by another status.
4. Pick a **Color** and click **Create status**.

Drag custom statuses to change their order. Edit or delete one from its row. When you delete a status, records that have it keep the value, shown as a plain badge.

You need permission to manage settings to change statuses.

---

## Auto-add

**Add people to WeldCRM automatically** puts the people your team has really been in touch with into WeldCRM. Choose the sources under **Add people from**:

| Source | Who is added |
| --- | --- |
| **WeldMail** | People you email, and people who reply to an email you sent |
| **WeldMeet** | People outside your workspace you invite to a meeting |
| **WeldDesk** | Customers an agent has replied to |

Turn on **Also add their company** to link each person to the company of their email domain. The company is created if it is not in WeldCRM yet. Free email addresses such as gmail.com never become a company.

Colleagues, your own domains and automated senders such as `noreply@` are never added.

---

## Tasks

**Schedule tasks in my calendar automatically** places new CRM tasks in a free slot of your calendar within your working hours. It is on by default and set for each person. Turn it off to keep CRM tasks out of your calendar unless you give them a start date; tasks already placed automatically are removed from your calendar.

---

## Fields and forms

Two more settings shape WeldCRM, and live in the main settings list:

- **Settings → Custom Fields**: add fields of your own to companies and people.
- **Settings → Object Templates**: choose which fields the **Add company** and **Add person** dialogs show.

---

## Next steps

- [Companies and people](/weldcrm/manage-contacts)
- [Tasks and notes](/weldcrm/tasks-and-notes)
- [Settings overview](/settings)
