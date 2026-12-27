---
title: Quotes, recurring invoices and time
description: Send a quote your customer can accept online, invoice the same thing on a schedule, and bill the hours your team tracked in WeldFlow.
screenshots_todo:
  - file: weldbooks-recurring-auto-send.png
    shows: The recurring invoice form with Finalize each invoice automatically ticked and Send each invoice automatically available below it
  - file: weldbooks-recurring-send-failed.png
    shows: The warning after Generate now when the invoice could not be e-mailed, with the Open the invoice button
---

Three ways to make invoices with less typing: turn an accepted quote into an invoice, let a recurring invoice make one on a schedule, or invoice the billable hours from WeldFlow. {% .lead %}

---

## Make a quote

1. Go to **Sales** → **Quotes** and click **New quote**.
2. Under **Who is it for**, choose the customer.
3. Give it a **Name of the quote**, such as "Website redesign".
4. Set **Valid from** and **Valid until**.
5. Add the lines, with quantity, price, VAT rate and discount.
6. Under **Notes and terms**, fill in **Notes for the customer**, **Payment terms** (for example "50% in advance, the rest within 14 days") and **Terms and conditions**.
7. Click **Create quote**.

The preview next to the form shows the quote as your customer will see it.

### Send it and let your customer accept

Open the quote and click **Send**. The e-mail works like the invoice e-mail: check **To**, the text and the attachments. With **Include the online link** on, your customer can look at the quote online and accept it.

On the online page, your customer clicks **Accept this quote**, fills in their **Full name** and **Email address**, ticks **I accept this quote and its terms** and clicks **Accept quote**. The quote changes to **Accepted**, and its **What happened** list shows who accepted it and when.

An accepted quote can no longer be changed. A quote whose **Valid until** date has passed shows **Expired** and can no longer be accepted online.

| Status | Meaning |
| --- | --- |
| **Draft** | Not sent yet |
| **Sent** | E-mailed to the customer |
| **Accepted** | The customer said yes |
| **Declined** | The customer said no |
| **Expired** | The valid-until date has passed |
| **Invoiced** | Fully invoiced |

### Turn the quote into an invoice

1. Open the quote and click **Make invoice**.
2. Choose **How much to invoice**:
   - **The whole quote (100%)**, or
   - **A share of the quote**, with a **Percentage of the quote**. This makes an advance invoice for that share of every line.
3. If you have more than one entity, choose **Invoice from**.
4. Click **Make invoice**.

A draft invoice is made. Check it, then finalize and send it as usual. For a quote invoiced in parts, the list shows its progress and the invoices made from it.

To stop the online link from working, click **Revoke link**. To remove a quote altogether, use **Delete quote**.

---

## Invoice on a schedule

For a retainer, a subscription or rent, let WeldBooks make the invoice for you.

1. Go to **Sales** → **Recurring** and click **New recurring invoice**.
2. Fill in a **Name**, such as "Monthly retainer", and choose the **Customer**.
3. Choose the **Frequency**: **Weekly**, **Every two weeks**, **Monthly**, **Quarterly**, **Twice a year** or **Yearly**.
4. Set the **Next issue date**, and an **End date (optional)** if it should stop.
5. Set the **Payment terms (days)** and an optional **Reference**.
6. Add the **Line items** and any **Notes**.
7. Choose whether to **Finalize each invoice automatically**, and whether to **Send each invoice automatically**.
8. Click **Save recurring invoice**.

Each day WeldBooks makes the invoices that are due. Without **Finalize each invoice automatically**, each one waits as a draft for you to check.

{% callout title="Automatic sending needs automatic finalizing" %}
**Send each invoice automatically** e-mails each new invoice to your customer, with the payment link and the PDF, the same way **Send** on an invoice does. It is only available together with **Finalize each invoice automatically**, because an invoice is sent once it is finalized. The invoice is marked as sent only when the e-mail went out.

If it cannot be sent, for example because the customer has no e-mail address, the invoice stays finalized and is not marked as sent. **Generate now** shows the reason, and the daily run sends a notification to the owners and admins of your workspace. Open the invoice, fix the address and click **Send**.
{% /callout %}

On a recurring invoice you can:

- click **Generate now** to make the next invoice straight away,
- click **Pause** to stop it for a while, and **Resume** to start again,
- **Delete** it. Invoices it already made stay.

If an invoice can't be finalized, for example because business details are missing, it stays a draft and WeldBooks tells you why. Open it, fix the problem and finalize it.

---

## Invoice tracked hours

Billable hours your team tracks in [WeldFlow](/weldflow) show up in WeldBooks until they are on an invoice.

1. Go to **Sales** → **Unbilled time**. You see the customers with unbilled hours.
2. Choose a customer and tick the hours to invoice. Set **From** and **To** to see only the hours of a period.
3. Under **Group the invoice lines**, choose **Per task**, **Per project**, **Per person**, **Per activity** or **Every entry**.
4. Check the invoice lines in the preview.
5. Click **Create invoice**, or **Add to an existing draft** to add the lines to a draft invoice of the same customer.

Each line shows where its hourly rate comes from: the time entry, the project or the team member. Hours without a rate are invoiced at zero until you set one on the project. VAT is added when the invoice is made.

### Costs of a project

Under **Costs** are the lines of approved supplier bills and the approved expense claims that belong to the customer's projects. Tick the ones your customer pays for; each becomes a line of its own. A bill counts without VAT, an expense claim at the amount claimed. Change the price on the draft to add a markup.

Each hour and each cost is invoiced once. Once hours are on an invoice, WeldFlow marks them **Invoiced** and they can't be changed there. To release them, delete the draft or credit the whole invoice.

---

## Next steps

- [Invoices and credit notes](/weldbooks/invoices)
- [Get paid online and send reminders](/weldbooks/get-paid)
- [Contacts](/weldbooks/contacts)
