---
title: Leave and sick reports
description: Set up leave types, approve leave requests, keep track of balances, and record sick reports in WeldHR.
---

WeldHR keeps two kinds of time away apart. **Leave** is time off that is requested and approved, such as holidays. **Absenteeism** holds sick reports, which need no approval. {% .lead %}

---

## Leave types

Each leave request has a leave type, such as holiday or unpaid leave. Set them up before people start requesting leave.

1. Go to **Settings → Apps → WeldHR** and open the **Leave types** tab.
2. Click **Add leave type**.
3. Fill in:

   | Field | Meaning |
   | --- | --- |
   | **Name**, **Colour** | How the type shows in lists and the calendar. |
   | **Paid** | Whether this leave is paid. |
   | **Requires approval** | When off, requests of this type are approved straight away. |
   | **Default allowance** | Days per year. Leave it empty for an unlimited allowance. |
   | **Block requests over the allowance** | When on, a request longer than what is left can't be submitted or approved. When off, HR and the employee only see a warning. |
   | **Active** | Only active types can be requested. |

4. Save.

A leave type that has requests can't be deleted; it is archived instead. Switch on **Include inactive** to see archived types.

---

## Leave requests

Go to **Time** → **Leave**. The **Requests** tab groups requests under **Pending**, **Approved** and **Rejected & cancelled**.

### Approve or reject

1. Open the actions menu (⋮) on a pending request.
2. Click **Approve** or **Reject**.
3. Optionally add a note. The employee sees it.
4. Confirm.

When a request is longer than what is left of the allowance, WeldHR warns you before you approve it. If the leave type blocks going over the allowance, reject the request or raise the allowance first.

The same menu has **Cancel request**, which notifies the employee, and **Delete**, which removes the request for good.

### Request leave for an employee

Employees usually request leave themselves in **My HR**. To enter a request for them:

1. Click **New leave request**.
2. Choose the **Employee** and the **Leave type**.
3. Enter the **Start date** and **End date**. WeldHR counts the working days (Monday to Friday) between them; enter a number under **Days (optional override)** to use another.
4. Optionally add a **Reason**, and click **Submit request**.

### Calendar

The **Calendar** tab shows everyone's leave by month, so you can see who is away when.

---

## Balances

On the **Balances** tab, choose an employee and a **Year** to see per leave type the **Allowance**, **Used**, **Pending** and **Remaining** days, and the employee's request history.

- For someone who started or leaves during the year, the default allowance is pro-rated, and the full allowance is shown next to it.
- Click **Edit allowance** to give this employee another allowance for that year. You need permission to change leave.

---

## Sick reports

Go to **Time** → **Absenteeism**. **Ongoing** lists who is sick now; a report moves to **Completed** the day after its last sick day.

### Report someone sick

Employees can always report sick themselves in **My HR**. To report for them:

1. Click **Report sick**.
2. Choose the **Employee** and the **First sick day**.
3. Under **Absence on the first day**, choose a full or half day.
4. Leave **Last sick day** empty while they are still absent.
5. Optionally add a **Note**, and click **Report sick**.

### Report recovery

When the employee is back, click **Report recovered** and enter the **Last sick day**: the last day of absence. Back at work today means the last working day before today.

A report marked **Within 4 weeks** started less than four weeks after the employee's previous sick report ended, so it continues the same absence period.

{% callout title="Medical details" %}
Don't record a diagnosis or other medical details in a sick report. Employees are told they don't have to share them.
{% /callout %}

---

## Next steps

- [Attendance and shifts](/weldhr/attendance)
- [My HR](/weldhr/my-hr)
- [Set up and run payroll](/weldhr/payroll)
