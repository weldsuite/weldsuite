---
title: US payroll
description: What WeldHR needs for payroll in the United States, and how to pay salaries by NACHA file and prepare the federal and state filings.
---

For an employer in the United States, WeldHR calculates federal income tax, Social Security, Medicare and FUTA, and state income and unemployment tax for supported states. It makes payslips, a NACHA payment file and the figures and forms for your filings. Read [Set up and run payroll](/weldhr/payroll) first; this page covers what is specific to the United States. {% .lead %}

{% callout title="You file and pay" %}
For US filings, WeldSuite prepares the figures and documents. You file the returns and pay the taxes yourself.
{% /callout %}

---

## Supported states

State income tax is calculated for Arizona, California, Colorado, Georgia, Illinois, Massachusetts, New Jersey, New York, North Carolina and Pennsylvania. Alaska, Florida, Nevada, New Hampshire, South Dakota, Tennessee, Texas, Washington and Wyoming are supported as states without a state income tax on wages.

An employee whose work state isn't supported gets an error in the pay run. Local taxes, such as city income taxes, are not supported.

---

## Employer details

When you add or edit a US employer in **Settings → Bookkeeping & payroll** → **Payroll employers**:

| Field | What to enter |
| --- | --- |
| **Registration number** | The **EIN** that payroll taxes are filed under. |
| **Number of employees** | Used for the size rules of state paid-leave programs. |
| **Federal deposit schedule** | **Monthly** or **Semiweekly**, as the IRS told you. |
| **Workweek starts on** | The first day of your workweek, for overtime. |

Under **State accounts and rates**, click **Add state** for every state you have employees in, and enter the **State code**, the **Withholding account number**, the **SUI account number** and the **SUI rate** for each year.

### Salary account

The salary account needs the **Account holder**, **Routing number**, **Account number**, **Account type** and **Bank name**, and the **NACHA company ID** your bank gave you for ACH files.

---

## Employee details

Open the employee's **Payroll** tab and click **Put on payroll**, or **Edit** on the **Payroll profile**. For the United States it has:

- **Work state**: state income tax and unemployment tax follow the work state.
- **State of residence**, when it differs. Only the work state is applied; WeldHR warns you to check whether the other state also needs withholding.
- **FLSA status**: **Non-exempt (overtime)** or **Exempt**.
- **Statutory employee** and **Covered by a retirement plan**, for box 13 of the W-2.
- **Exempt from FICA** and **Exempt from FUTA**, when they apply.

Under **Payment details**, enter the **Social Security number**, date of birth, the bank account (routing number, account number and account type), the home address and the identity document.

### Tax forms

Employees sign their **Form W-4** in **My HR** → **Payroll** → **Tax forms**, and their state withholding certificate where their state has one. To record a form they filled in on paper, click **Enter a paper form** on the **Tax forms** card. Without a W-4 on file, tax is withheld as Single without adjustments.

### Pay components

Under **Recurring components**, you can add 401(k) and Roth 401(k) deferrals, a 401(k) employer match, a Section 125 health premium, an employer health contribution, HSA and dependent care (FSA) contributions, a taxable allowance or a deduction from net pay. One-off items in a pay run include overtime hours, a bonus, commission and cash tips.

---

## Pay salaries

After you approve the run, click **Download NACHA file**. Upload it at your bank to pay the net salaries by ACH from the employer's salary account. Then click **Mark as paid**.

---

## Filings

Approved runs produce these filings under **Filings**:

| Filing | What it is |
| --- | --- |
| **Form 941** | The quarterly federal return. |
| **Form 940** | The annual federal unemployment (FUTA) return. |
| **W-2 / W-3** | The annual wage statements and their transmittal. |
| **State withholding** | The state income tax report, per state. |
| **State unemployment (SUI)** | The state unemployment report, per state. |

For each filing:

1. Open its actions menu and click **Generate**. WeldHR builds the figures and a PDF.
2. Click **Download** to get the files.
3. File the return and pay the tax yourself.
4. Click **Mark as filed**, and enter the **Reference (optional)** and the date under **Filed on**.

Each employee's W-2 is under **Annual statements** in **My HR** → **Payroll**, and on the **Payslips** card of their **Payroll** tab.

---

## Next steps

- [Set up and run payroll](/weldhr/payroll)
- [My HR](/weldhr/my-hr)
- [WeldBooks](/weldbooks)
