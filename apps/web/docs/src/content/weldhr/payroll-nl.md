---
title: Dutch payroll
description: What WeldHR needs for payroll in the Netherlands, and how to pay salaries by SEPA and file the loonaangifte.
---

For an employer in the Netherlands, WeldHR calculates the loonheffingen, the employee insurance premiums and the holiday allowance, makes Dutch or English payslips, a SEPA payment file and the monthly loonaangifte. Read [Set up and run payroll](/weldhr/payroll) first; this page covers what is specific to the Netherlands. {% .lead %}

---

## Employer details

When you add or edit a Dutch employer in **Settings → Bookkeeping & payroll** → **Payroll employers**:

| Field | What to enter |
| --- | --- |
| **Registration number** | The **Loonheffingennummer**: nine digits, an L and two digits, for example 123456789L01. |
| **Sector code** | The sector of your business, for the Whk and sector premiums. |
| **Holiday allowance (%)** | The percentage of the salary, such as 8. |
| **Holiday allowance paid in** | The month it is paid out, or **With every payslip**. |
| **Payslip language** | **Nederlands** or **English**. This is also the language of the loonaangifte summary. |
| **Contact person**, **Contact phone** | Needed for the loonaangifte. |

Under **Rates per year**:

- **Whk premium (%)**: the rate the Belastingdienst sends you each year. Rates for the coming year are provisional until published.
- **Aof premium**: **Decide automatically**, **Low rate (small employer)** or **High rate**.

Dutch payroll runs monthly, so give the employer a monthly pay schedule.

---

## Employee details

Open the employee's **Payroll** tab and click **Put on payroll**, or **Edit** on the **Payroll profile**. For the Netherlands it has:

- **Contract**: **Written contract**, **Open-ended contract**, **On-call contract** (zero-hours or min-max), **Director-major shareholder (DGA)**, and the **Contract hours per week**.
- **Employee insurances**: whether the employee is insured for WW, ZW and WIA/WAO. Leave these on **Decide automatically** unless the law differs for this employee.
- **30% ruling**: switch on **30% ruling applies**, with the dates **From** and **Until** and the **Percentage**. From 2027 the percentage is at most 27. A payslip with 30 still calculates, with a warning: it is only allowed for employees who already had the ruling applied in 2023.
- **Details for the loonaangifte**: **Initials**, **Surname prefix** (such as "van"), **Gender** and **Nationality (2 letters)**, as on the identity document.

Under **Payment details**, enter the **BSN**, date of birth, the IBAN, the home address and the identity document. Record when you checked the original document under **ID checked on**. Without a valid BSN and a recorded ID check, the anonymous (highest) wage tax rate is applied.

### Loonheffingskorting

The employee chooses in **My HR** → **Payroll** → **Tax forms** whether to **Apply the loonheffingskorting at this employer**. It can only be applied at one employer at a time. When an employee filled in the form on paper, record it with **Enter a paper form** on the **Tax forms** card.

### Pay components

Under **Recurring components**, you can add items such as a travel allowance, home-working allowance, company car, pension contributions, a taxable allowance or a deduction from net pay. One-off items in a pay run include a bonus, commission, 13th month, leave payout, holiday allowance payout, sick pay and a transition payment.

WeldHR checks things like the statutory minimum wage, sick pay below 70% and a DGA salary below the usual wage, and lists them under **Needs attention** in the run.

---

## Pay salaries

After you approve the run, click **Download SEPA file**. Upload it in your business bank account to pay the net salaries from the employer's salary account. Then click **Mark as paid**.

---

## The loonaangifte

When a run is approved, the month's **Loonaangifte (payroll tax return)** appears under **Filings**, with its due date, the amount due and the payment reference (betalingskenmerk).

1. Open the filing's actions menu and click **Generate**. WeldHR builds the return from the final payslips, with a summary PDF. If the return has errors, they are listed so you can fix them first, for example a missing BSN, address or surname prefix.
2. Click **Download** to get the files.
3. File the return with the Belastingdienst yourself, and pay the amount due with the payment reference.
4. Click **Mark as filed**, and enter the **Reference (optional)** and the date under **Filed on**.

{% callout title="Sending from WeldSuite" %}
Sending the loonaangifte to the Belastingdienst from WeldSuite (through Digipoort) is not available on WeldSuite EU. File it yourself and mark it as filed.
{% /callout %}

The **Jaaropgaaf** (annual statement) of each employee is made from the year's final payslips. It is under **Annual statements** in **My HR** → **Payroll**, and on the **Payslips** card of the employee's **Payroll** tab.

---

## Next steps

- [Set up and run payroll](/weldhr/payroll)
- [My HR](/weldhr/my-hr)
- [WeldBooks](/weldbooks)
