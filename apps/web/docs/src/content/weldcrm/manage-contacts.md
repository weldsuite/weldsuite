---
title: Companies and people
description: Add companies and people to WeldCRM one at a time, from a file or automatically, and keep their details up to date.
---

Companies and people are the heart of WeldCRM. Add them by hand, import them from a spreadsheet, or let WeldCRM add the people your team already emails and meets. {% .lead %}

---

## Open companies or people

1. Open **WeldCRM** from the app rail.
2. Click **Companies** or **People** in the sidebar.

Each opens a table of records. Click a row to open the record in a side panel without losing your place in the table. See [Record pages](/weldcrm/record-pages).

---

## Add a person

1. On **People**, click **New person**.
2. Fill in the fields in the **New person** dialog. A person needs at least a first name, a last name or an email address.
3. Click **Create person**.

{% figure src="/images/help/weldcrm-add-person.png" alt="Add person dialog filled in for Taylor Brooks with an email address, a direct phone number and the job title Head of Operations, with Create person at the bottom" caption="The dialog, filled in for a new contact." /%}

{% screenshot shows="the New person dialog filled in for a new contact" /%}

If someone with the same email address is already in WeldCRM, the dialog says so and offers **Open existing person** instead of making a duplicate.

{% video src="/videos/help/weldcrm-manage-contacts.mp4" poster="/videos/help/weldcrm-manage-contacts.jpg" title="How to add a person in WeldCRM" caption="Create a person from the People list and open the new record." /%}

To link the person to a company, open their record, go to the **Companies** tab and click **Add company**.

---

## Add a company

1. On **Companies**, click **New company**.
2. Type the name in the **Name** field. WeldCRM suggests companies from a register while you type, and picking one fills in the details. You can also ignore the suggestions and type any name:
   - For a Dutch company, type its name or KvK number and pick it from the suggestions. WeldCRM fills in the name, KvK number, address, industry and number of employees from the KvK register.
   - For a company elsewhere in the EU, enter its VAT number in the **Name** field, such as `BE0123456789`. WeldCRM checks the number with VIES, the EU's VAT register, and fills in the name and address where the country shares them. Germany and Spain, among others, only say whether the number is valid.
3. Enter or correct any other details. At least the company name is required.
4. Click **Save company**.

To update a Dutch company later, open it and choose **Refresh from KvK** in its **⋯** menu. WeldCRM shows what differs from the KvK register; tick what to take over and click **Update company**. The option appears when the company has a KvK number of eight digits.

A new company starts with the status Prospect. To add people to it, open the company, go to the **People** tab and click **Add person**.

Each workspace can look up 100 Dutch companies a day. When that's used up, or a register can't be reached, fill in the details by hand.

{% callout title="Which fields the dialogs show" %}
The fields in **New person** and **Add company** come from your object templates. An admin can change them in **Settings → Object templates**, and add fields of your own in **Settings → Custom fields**.
{% /callout %}

---

## Import from a spreadsheet

1. On **Companies** or **People**, click **Import/Export** and choose **Import CSV/Excel**.
2. Drop a CSV or Excel file of up to 50,000 rows, or click **Download template** first for a file with the right columns.
3. Under **Match your columns**, check which WeldCRM field each column of your file fills. Choose **Skip this column** for anything you don't want to import.
4. Click **Import**. The button shows how many rows will be imported.

Rows that match an existing record are updated instead of added twice. WeldCRM matches on Party code first, then on email address. Each person row needs a Party code, an email address or a first name; each company row needs a Party code, a name or an email address.

---

## Add people automatically

WeldCRM adds the people your team works with by itself, so nobody has to click **Add to CRM**. It is on by default; an admin can turn it off, or switch off a source, in **Settings → Apps → WeldCRM → Auto-add**.

- **WeldMail**: people you email, and people who reply to an email you sent. Someone who only writes in is not added until you answer.
- **WeldMeet**: people outside your workspace you invite to a WeldMeet meeting.
- **WeldDesk**: customers an agent has replied to in WeldDesk.
- **WeldSign**: people you send a document to sign. With a signing order, each signer is added when it is their turn. People who only get a copy are not added.
- **WeldForms**: people who submit a form with their email address: a verified one, or the answer to the form's first email or contact question. A form with its own WeldCRM integration follows that integration instead.
- **WeldCalendar**: people who book a time on a booking page. The guests they bring are not added.
- **WeldPanel**: users of your product or website, once WeldPanel knows their email address. This source is off until an admin turns it on. Anonymous visitors and bots are never added.

Colleagues, your own email domains and automated senders such as `noreply@` are never added. Turn on **Also add their company** to link each person to the company of their email domain (jan@acme.com goes to Acme, which is created if it isn't in WeldCRM yet). Free email addresses such as gmail.com never become a company.

A person WeldSuite knows from email or the helpdesk but who is not in your CRM yet shows **Add to CRM** on their record. Click it to add them.

---

## Mark a lead

WeldCRM has no separate lead list: a lead is a person with the **Lead** box ticked.

1. On **People**, open **View settings** and show the **Lead** column.
2. Tick **Lead** for the people you are qualifying.
3. Sort on the **Lead** column to bring them to the top, or select them and click **Add to list** to keep them together.

When a lead becomes a real opportunity, open their company and add a deal from the **Deals** tab. See [Pipelines and deals](/weldcrm/sales-pipeline).

To find new leads outside your CRM, use [WeldData](/welddata).

---

## Edit, archive or delete

- **Edit in the table**: click a cell and type. Changes are saved as you go.
- **Edit in the record**: open the record and change a field on the **Details** tab.
- **Archive**: in the record's more actions menu, choose **Archive**. An archived record shows a banner with **Unarchive** to bring it back.
- **Delete**: choose **Delete** in the record's more actions menu, or select rows in the table and delete them from the selection bar.

---

## Next steps

- [Record pages](/weldcrm/record-pages)
- [Lists, filters and views](/weldcrm/lists-and-views)
- [Pipelines and deals](/weldcrm/sales-pipeline)
- [WeldCRM settings](/weldcrm/settings)
