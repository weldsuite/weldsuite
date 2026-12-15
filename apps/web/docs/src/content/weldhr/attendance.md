---
title: Attendance and shifts
description: Record when employees worked, plan their shifts, post open shifts, handle shift requests and import attendance from a CSV file.
---

**Attendance** in WeldHR holds the hours people worked and the shifts you plan for them. Employees clock in from **My HR** or the WeldHR app; you add, check and approve the records. {% .lead %}

---

## The Attendance page

Go to **Time** → **Attendance**. The page has five tabs:

| Tab | What it is for |
| --- | --- |
| **Records** | Clock-in records: when someone started, stopped and took a break. |
| **Schedule** | The planned shifts, by day, week or month. |
| **Open shifts** | Shifts nobody is on yet, for employees to sign up for. |
| **Requests** | Sign-ups for open shifts and shifts employees propose. |
| **Import** | Attendance records from a CSV file. |

---

## Records

The **Records** tab lists the attendance records, with the time worked, minutes late and where each record came from: **My HR**, **Manual**, **Import** or **API**. Above the list you see the attendance rate, worked hours, late minutes and absences over the last 30 days.

Filter by date (**From**, **To**), **Employee**, **Status** or client account, or switch on **Needs approval only**.

### Add a record

1. Click **Add record**.
2. Choose the **Employee** and the **Date**.
3. Enter **Clock in**, **Clock out** and the **Break (minutes)**. When the clock-out is before the clock-in, the record runs overnight.
4. Leave **Status** on **Automatic**, or choose Present, Late, Absent, Excused, Remote or Half day.
5. Optionally add **Notes**, and click **Add record**.

### Approve records

Records need approval before they count for payroll. Select records in the list and approve them, or click **Approve all pending** to approve every unapproved record in the list as it is filtered now.

---

## Schedule

The **Schedule** tab shows the planned shifts, with **Day**, **Week** and **Month** views. Use **Today**, **Previous** and **Next** to move through time, and **Filter** to show one department. The day view shows how many people are scheduled per hour. Leave and sick days show in the schedule too.

### Add a shift

1. Click **Add shift**.
2. Choose the **Employee**, and optionally a **Client account** if you plan work for a client.
3. Enter the **Date**, **Start time** and **End time**. Switch on **Ends the next day** for a night shift.
4. Optionally enter the **Type of work** (for example, Cashier), a **Break start** and **Break end**, and **Notes**.
5. Click **Add shift**.

Click a shift to see it, change it or delete it. Employees see their shifts in **My HR** → **Schedule**.

---

## Open shifts

An open shift is a shift nobody is on yet. Employees sign up for it in My HR or the WeldHR app, and you choose who gets it.

1. On the **Open shifts** tab, click **Post open shift**.
2. Under **Visible to**, choose a department, or leave it for everyone. Only that department and the ones under it see the shift.
3. Enter the date, times and **People needed**, and optionally the type of work, a break and notes.
4. Click **Post shift**.

The list shows how many spots are filled and how many sign-ups are waiting. Click **Review sign-ups** to go to the requests. **Withdraw** stops new sign-ups and cancels the ones still waiting; people already approved keep their shift.

---

## Requests

The **Requests** tab lists sign-ups for open shifts and shifts employees propose themselves in the WeldHR app. Pending ones are at the top.

- **Approve** adds the shift to the schedule.
- **Decline** asks for an optional note, which the employee sees.

---

## Import attendance

To bring over records from another system or a spreadsheet:

1. On the **Import** tab, click **Download CSV template** for an example.
2. Paste the CSV, or upload the file. The columns are `employee`, `date`, `clock_in`, `clock_out`, `break_minutes`, `status` and `notes`. The employee is an email address or an employee number; the date is written as YYYY-MM-DD.
3. Click **Check**. WeldHR marks every row as valid or invalid and says what is wrong.
4. Click **Import rows** to import the valid rows.

WeldHR shows how many records it created and updated, and which rows it could not import.

---

## Work locations

You can require employees to be at work when they clock in from My HR or the WeldHR app.

1. Go to **Settings → Apps → WeldHR** and open the **Work locations** tab.
2. Click **Add location** and enter the **Name** and **Address**.
3. Set the point with **Latitude** and **Longitude**, or click **Use my current location** when you are there.
4. Set the **Radius (metres)**, between 25 and 5000. A device this close to the point counts as being there.
5. Save, and switch on **Require a work location to clock in**.

While the switch is on, employees can only clock in or out at one of the active locations. To limit an employee to some locations, set **Work locations** on their employee record.

{% callout title="Add a location first" type="warning" %}
If you switch on **Require a work location to clock in** without an active location, nobody can clock in or out.
{% /callout %}

Whether employees can clock in at all is set on the **Self-service** tab, see [My HR](/weldhr/my-hr#what-the-workspace-allows).

---

## Next steps

- [Leave and sick reports](/weldhr/leave-and-absence)
- [Set up and run payroll](/weldhr/payroll)
- [My HR](/weldhr/my-hr)
