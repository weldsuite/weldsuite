---
title: Set up and run payroll
description: Set up payroll employers, pay schedules and employees in WeldHR, then calculate, approve and pay a pay run.
---

WeldHR calculates salaries for employers in the Netherlands and the United States. It makes the payslips, the bank payment file and the tax returns. WeldSuite does not move money: you upload the payment file at your bank, and file the returns yourself. {% .lead %}

---

## Before you start

Payroll is under **Payroll** in the WeldHR sidebar. Payroll access has four levels, which admins give per role in [Team and permissions](/settings/team-and-permissions):

| Permission | What it allows |
| --- | --- |
| **View pay runs, payslips and filings** | See everyone's pay, payslips, totals and tax filings. |
| **Prepare payroll** | Set up employees' pay, tax details and bank details; start and calculate pay runs. |
| **Approve and pay payroll** | Approve calculated pay runs, download payment files and mark runs as paid. |
| **Manage payroll settings and filings** | Change employers and pay schedules, and generate and record tax filings. |

The payroll **Overview** shows a checklist, **Get ready for your first run**: add your employer, create a pay schedule, put employees on payroll and complete their details. The sections below follow it in that order.

---

## Add your employer

The employer is the legal entity that pays the salaries. It must be a legal entity in the Netherlands or the United States; add one in **Settings → Legal entities** first if needed.

1. Go to **Settings → Bookkeeping & payroll** and open the **Payroll employers** tab.
2. Click **Add employer**.
3. Choose the **Legal entity**. Its name, country, currency and address are used. The legal entity can't change after you create the employer.
4. Under **Registration number**, enter the loonheffingennummer (Netherlands) or the EIN (United States), or pick one the entity already has.
5. Optionally enter a **Label**, to tell registrations of the same entity apart.
6. Choose the **Salary account**: the bank account of the legal entity that salaries are paid from.
7. Optionally switch on **Four-eyes approval**: the person who calculates a run then can't approve it.
8. Fill in the country details, see [Dutch payroll](/weldhr/payroll-nl#employer-details) or [US payroll](/weldhr/payroll-us#employer-details), and save.

The employer card lists anything **Still to complete**. Its menu has **Edit**, **Activate** or **Deactivate**, and **Delete**, which only works while no pay run uses the employer.

---

## Pay schedules

A pay schedule says how often an employer pays, and on which day. Each schedule gets a pay run per period.

1. Go to **Settings → Apps → WeldHR** and open the **Pay schedules** tab.
2. Click **Add schedule**.
3. Enter a **Name**, such as Monthly salaries, and choose the employer.
4. Choose the **Frequency**: **Monthly**, **Every four weeks**, **Twice a month**, **Every two weeks** or **Weekly**. Dutch payroll runs monthly.
5. Set **First period starts on**. This can't be changed later.
6. Choose the **Pay date**: **On a fixed day of the month** (a weekend moves it to the business day before), **A number of days after the period**, or **On the last business day**.
7. Save.

An inactive schedule gets no new runs. A schedule with pay runs can't be deleted; deactivate it instead.

---

## Payroll employees

**Payroll employees** lists everyone in WeldHR under **Needs attention**, **Ready** and **Not on payroll**. Click an employee to open their **Payroll** tab, which has these cards:

| Card | What you set |
| --- | --- |
| **Payroll profile** | Click **Put on payroll**, choose the **Employer** and **Pay schedule**, and set the **Payroll start date**. Country details follow. |
| **Compensation** | Click **Add pay rate**: a **Salary** or **Hourly** rate, the **Amount**, **Per** which period, the **Hours per week** and **Effective from**. A new rate ends the previous one. **Back-date the change** allows a date inside an approved period; correct the runs affected afterwards. |
| **Recurring components** | Items that return every period, such as allowances, pension or a company car. Click **Add component**. |
| **Tax forms** | The employee signs these in My HR. Click **Enter a paper form** to record a form they filled in on paper. |
| **Payment details** | BSN or Social Security number, date of birth, bank account, home address and identity document. Stored encrypted; numbers are masked and can only be replaced. |
| **Payslips** | Every payslip, and the annual statements. |

---

## Complete their details

An employee is ready when they have a pay rate, tax details and a bank account. Employees see what is missing under **To do** in **My HR** → **Payroll**, and can fill it in themselves. The **Needs attention** group says what is still missing for each employee.

---

## Run payroll

### Start a run

On the payroll **Overview**, **Next pay periods** lists the coming period of each active schedule. Click **Start run**. Or go to **Pay runs** and click **New pay run**:

1. Choose the **Employer**.
2. Under **Type of run**, choose:
   - **Regular**: the next unpaid period of a pay schedule. Choose the **Pay schedule**, and leave the dates empty to use its next period.
   - **Off-cycle**: pays chosen employees for a period and pay date of your choice. Enter the **Period start**, **Period end** and **Pay date**, and tick the people under **Employees**.
3. Optionally add **Notes**, and click **Start run**.

### Prepare the run

A run moves through **Draft**, **Calculated**, **Approved** and **Paid**.

1. Click **Collect hours & expenses**. WeldHR picks up approved attendance records, leave, sick reports and approved expense declarations for the period.
2. Check each employee's **Inputs**. Click **Add input** for a one-off item in this run only, such as a bonus or a deduction. Untick an employee to leave them out of this run.
3. Click **Calculate**. Each employee gets a draft **Payslip**, and the totals appear.
4. Read **Needs attention**. Errors must be fixed before the run can be approved; warnings are for your information. After a fix, click **Recalculate**.

Until the run is approved, **Change** next to the pay date lets you move it.

### Approve and pay

1. Click **Approve**. This makes the payslips final and prepares the payment file and the filings. It can't be undone. With four-eyes approval on, someone other than the person who calculated the run must approve it.
2. Click **Download SEPA file** (Netherlands) or **Download NACHA file** (United States), and upload it at your bank.
3. Once the payment is made, click **Mark as paid**. Expense declarations in the run move to **Paid**.

Employees see their payslip in **My HR** → **Payroll**. **Download report (CSV)** gives you the run's figures.

### Bookkeeping

When WeldBooks is enabled for the employer's legal entity, approving a run posts its journal to WeldBooks. If posting fails, click **Retry journal**. See [WeldBooks](/weldbooks).

### Cancel or correct

- **Cancel run** discards a run that isn't approved yet, with its draft payslips. You can start a new run for the same period.
- **Start correction run** adjusts a run that was already approved, without changing its payslips.

---

## Filings

**Filings** lists the tax returns that approved runs produce, grouped under **To do**, **Submitted** and **Filed**, with the **Due date**, **Amount due** and **Payment reference**. The payroll **Overview** shows the filings due in the next 45 days.

Use the actions menu on a filing:

- **View details**: the figures and the history.
- **Generate**, or **Regenerate**: build the return from the final payslips.
- **Download**: the files of the return.
- **Mark as filed**: once you have filed the return yourself. Enter the **Reference (optional)** of the tax authority and the date under **Filed on**.

What each country files is in [Dutch payroll](/weldhr/payroll-nl#the-loonaangifte) and [US payroll](/weldhr/payroll-us#filings).

---

## Next steps

- [Dutch payroll](/weldhr/payroll-nl)
- [US payroll](/weldhr/payroll-us)
- [Expense declarations](/weldhr/expenses)
