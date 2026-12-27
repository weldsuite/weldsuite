---
title: Project finance
description: Follow what a project costs, compare it with what is done, forecast the final cost, and invoice the billable hours or a fixed price in installments.
---

The **Finance** tab brings a project's costs together, from logged hours and from bills, purchases and expenses in other apps, and sets them against the budget and the work done. {% .lead %}

The tab has four parts, switched with the buttons at the top: **Overview**, **Costs**, **Forecast** and **Invoicing**.

{% callout title="Who sees the amounts" %}
Amounts are only shown to project managers and to people whose role has **See project finance figures**. Everyone else sees percentages only.
{% /callout %}

---

## Set the budget

Open the project's **Settings** and fill in the **Budget amount**, **Currency** and **Budgeted hours** under **Budget** on **General**, then click **Save budget**. Project managers and admins can do this. You can also fill them in under **All Projects** when you create a project.

Values agreed in a [signed-off baseline](/weldflow/gantt#sign-off-the-baseline) are read-only there: they change only through an approved [change request](/weldflow/governance).

---

## Where the costs come from

| Source | Where it is recorded |
| --- | --- |
| **Time** | Approved hours from the project's [timesheet](/weldflow/time-tracking) |
| **Bill** | Supplier bills in WeldBooks |
| **Journal** | Journal lines in WeldBooks |
| **Purchase** | Purchase order lines tagged with the project |
| **Expense** | Expense claims in WeldHR |

To count a cost toward a project, pick the project in the **Project** field when you enter it: on a bill, a journal entry, a categorised bank transaction or a reviewed document in WeldBooks, or on an expense claim in WeldHR. Lines in another currency than the project's are left out, and the page tells you how many.

---

## Overview

The chart shows three lines over time:

- **Planned value**: what should be done by now, according to the baseline.
- **Earned value**: what is actually done.
- **Actual cost**: what has been spent.

When earned value runs behind planned value, the project is late. When actual cost runs above earned value, the work costs more than planned.

**Cost by deliverable** breaks the cost down per deliverable: budget, labour, expenses, purchases, actual cost, **Committed** (open purchase orders), forecast and variance.

The chart and the forecast need a budget and a signed-off baseline. Until then, the page lists the costs only. See [Gantt, dependencies and phases](/weldflow/gantt#sign-off-the-baseline).

---

## Costs

**Costs** lists every cost line of the project with its **Date**, **Source**, **Description**, **Status** and **Amount**, and the committed amount of open purchase orders. Time is grouped per week, with the approved hours and the number of people.

---

## Forecast

The forecast at completion is what the project is expected to cost when it is done. WeldFlow calculates it from the budget and the cost performance so far.

A project manager can replace it with a figure of their own:

1. Open **Forecast**.
2. Under **Manual forecast**, enter the **Forecast at completion** and a **Reason**.
3. Click **Save forecast**.

The **Forecast history** shows every manual forecast with its reason. Click **Use the calculated forecast** to go back to WeldFlow's figure.

---

## Invoicing

**Invoicing** shows what of the project is **Invoiced**, **In draft** and still to invoice: the **Unbilled hours** and their value. You need access to WeldBooks to see it.

Before you can invoice, set the project's **Customer** and **Hourly rate** under **Settings → General → Billing**.

Click **Create invoice** to open the project's billable hours in WeldBooks and put them on an invoice. Supplier bills and approved expense claims that are booked to the project can go on the same invoice. See [Invoice tracked hours](/weldbooks/quotes-and-recurring#invoice-tracked-hours).

Hours that are on an invoice are marked **Invoiced** in the timesheet and can't be changed there. To change them, credit the whole invoice first.

### Bill a fixed price in installments

Under **Installments** you invoice a fixed price in parts, for example 30% at the start and 70% on delivery.

1. Fill in the **Project price**, excluding tax, and click **Save price**. You only need it for percentages.
2. Click **Add installment** and give it a name.
3. Choose **Percentage** or **Amount** and fill it in.
4. Choose **On a date** and pick the date, or **At a milestone** and pick one of the project's [milestones](/weldflow/gantt).
5. Click **Save**.

When the date arrives, or when someone marks the milestone as completed in the **Gantt**, WeldBooks makes a draft invoice for the project's customer and notifies the project manager. Dates are checked once a day, at night. Nothing is sent to your customer: open the draft, check it and send it yourself. Click **Create invoice** to make the draft earlier.

| Status | Meaning |
| --- | --- |
| **Planned** | Not due yet |
| **Due** | The date has passed or the milestone is completed, and there is no invoice yet |
| **In draft** | The draft invoice is ready to check and send |
| **Invoiced** | The invoice is final |

If something is missing, such as the project's customer, the installment says what to set. An installment that is on an invoice can't be changed. Delete the draft invoice first; WeldBooks doesn't make that draft again by itself, so click **Create invoice** when you want a new one.

{% callout title="Hours on a fixed-price project" %}
Logged hours still show under **Unbilled hours**. If the fixed price covers them, mark them as non-billable so they aren't invoiced as well.
{% /callout %}

---

## Next steps

- [Track time](/weldflow/time-tracking)
- [Governance](/weldflow/governance)
- [WeldBooks](/weldbooks)
