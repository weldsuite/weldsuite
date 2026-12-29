---
title: WeldCRM settings
description: Set up customer statuses, automatic adding of people and task scheduling for WeldCRM.
---

WeldCRM's settings are in **Settings → Apps → WeldCRM**. They have four tabs: **Customer statuses**, **Auto-add**, **Inbox** and **Tasks**. {% .lead %}

---

## Customer statuses

Every company and person has a status. WeldCRM starts with five built-in statuses: Prospect, Active, Inactive, Churned and Blacklisted. Rename, recolor or delete them, and add your own for the stages your customers go through.

1. Click **Add status**.
2. Enter a **Name**, such as On hold.
3. Check the **Slug**: a short code made of lowercase letters, numbers and underscores, such as `on_hold`. It must not be used by another status.
4. Pick a **Color** and click **Create status**.

Drag statuses to change their order. A new company gets the status at the top, unless you pick another one.

Edit or delete a status from its row. A built-in status keeps its slug, because companies and people store it; you can change its name and color. While you keep its original name, everyone sees it in their own language.

When you delete a status, records that have it keep the value, shown as a plain badge. To bring a deleted status back, add a status with the same slug.

You need permission to manage settings to change statuses.

---

## Auto-add

**Add people to WeldCRM automatically** puts the people your team has really been in touch with into WeldCRM. Choose the sources under **Add people from**:

| Source | Who is added |
| --- | --- |
| **WeldMail** | People you email, and people who reply to an email you sent |
| **WeldMeet** | People outside your workspace you invite to a meeting |
| **WeldDesk** | Customers an agent has replied to |
| **WeldSign** | People you send a document to sign |
| **WeldForms** | People who submit a form with their email address |
| **WeldCalendar** | People who book a time on your booking pages |
| **WeldPanel** | Users of your product or website, once WeldPanel knows their email address |

Every source is on by default except **WeldPanel**, because a product can have many users. Turning a source on adds people from then on, not the ones who came before.

Turn on **Also add their company** to link each person to the company of their email domain. The company is created if it is not in WeldCRM yet. Free email addresses such as gmail.com never become a company.

Colleagues, your own domains and automated senders such as `noreply@` are never added.

---

## Inbox

Choose which signals the [Inbox](/weldcrm/inbox) shows: overdue invoices, stalled signature requests, interested replies, unhappy customers, late support, and customers who use your own product much more or less. All are on by default, except **Usage of individual people**. A kind you turn off disappears from the Inbox for everyone.

Under **Your own rules** you add what you want to follow up yourself, such as customers nobody spoke to for 30 days. See [Make your own rules](/weldcrm/inbox#make-your-own-rules).

---

## Tasks

**Schedule tasks in my calendar automatically** places new CRM tasks in a free slot of your calendar within your working hours. It is on by default and set for each person. Turn it off to keep CRM tasks out of your calendar unless you give them a start date; tasks already placed automatically are removed from your calendar.

---

## Fields and forms

Two more settings shape WeldCRM, and live in the main settings list:

- **Settings → Custom fields**: add fields of your own to companies and people.
- **Settings → Object templates**: choose which fields the **Add company** and **New person** dialogs show.

---

## Next steps

- [Companies and people](/weldcrm/manage-contacts)
- [Tasks and notes](/weldcrm/tasks-and-notes)
- [Settings overview](/settings)
