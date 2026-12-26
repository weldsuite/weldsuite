---
title: Pipelines and deals
description: Create a pipeline in WeldCRM, set up its stages, and move deals from first contact to won or lost.
---

A pipeline is a board of stages. Each deal is a card that moves from stage to stage until you win or lose it. {% .lead %}

---

## Create a pipeline

1. In the WeldCRM sidebar, click **Add pipeline** next to **Deals**.
2. Enter a name, such as New business or Renewals, and pick a color and an icon.
3. Click **Create pipeline**.

A new pipeline starts with six stages, each with the chance of winning a deal in that stage:

| Stage | Probability |
| --- | --- |
| Lead | 10% |
| Qualified | 25% |
| Proposal | 50% |
| Negotiation | 75% |
| Won | 100% |
| Lost | 0% |

Rename, add or remove stages to match how you sell.

---

## Set up the stages

Open the pipeline from the sidebar. The stages are the columns of the board.

{% figure src="/images/help/weldcrm-pipeline.png" alt="Sales pipeline board with deals in the Lead, Qualified, Proposal, Negotiation and Won columns; each card shows the company, value in euros, probability and close date" caption="Each stage is a column, and each card shows a deal's company, value, probability and close date." /%}

- **Add a stage**: in the **Add new stage** column at the end, enter a name, pick a color and click **Add**.
- **Reorder stages**: drag a stage header to another place.
- **Change a stage**: open the menu in the stage header:
  - **Rename stage**
  - **Track time in stage**: show on each card in the stage how long the deal has been there.
  - **Confetti**: celebrate when a deal is dropped in this stage. Good for Won.
  - **Hide stage**: take the column off the board. Hidden stages show as "hidden" at the end of the board; click **Unhide** to bring one back.
  - **Delete stage**: only possible once the stage has no deals left.

### Totals under each stage

Click **Add calculation** at the bottom of a stage to show a number for it:

| Calculation | Shows |
| --- | --- |
| **Total Value** | The sum of the deal values |
| **Average Deal Size** | The average deal value |
| **Win Rate** | The stage's probability |
| **Weighted Value** | Each deal's value times its probability, added up |
| **Distribution** | The stage's share of the value in the whole pipeline |
| **Custom Formula** | The result of your own formula over the stage's deals |

A custom formula uses `total_value`, `average_value` and `count`, the signs `+ - * /` and brackets. `SUM`, `AVG`, `MIN`, `MAX` and `COUNT` work on `deals`, for example `MAX(deals) * 0.5`. A formula that can't be read is not applied.

With deals in more than one currency, an amount is shown per currency. A plain number based on the amounts, such as `total_value / average_value`, shows **Mixed currencies**.

---

## Add a deal

1. Click **Add deal** in the toolbar, or **New deal** at the bottom of a stage.
2. Fill in **Create deal**:
   - **Deal name** and an optional description.
   - **Stage**, **Value**, **Currency** and **Probability**.
   - **Close date**: when you expect to close.
   - **Company**: required. Every deal belongs to a company.
3. Click **Create deal**.

You can also add a deal from a company or person: open the record, go to the **Deals** tab and click **New deal**. It goes into your default pipeline.

---

## Move a deal

Drag the card to another stage. The move shows up on the **Activity** timeline of the deal's company.

{% video src="/videos/help/weldcrm-sales-pipeline.mp4" poster="/videos/help/weldcrm-sales-pipeline.jpg" title="Move a deal through your pipeline" caption="Open a pipeline and drag a deal card to the next stage." /%}

Use the toolbar to find deals on a busy board: **Search deals...**, or filter by **Stage**, **Value**, **Probability** or **Company**.

---

## Open a deal

Click a card to open the deal in a side panel.

| Tab | What it holds |
| --- | --- |
| **Details** | Amount, currency, stage, status, probability, close date, owner, type, lead source, campaign, next step, win or loss reason, tags and description |
| **Activity** | Everything that happened on the deal |
| **Company** | The company the deal belongs to |
| **Contacts** | The people involved |
| **Invoices** | The deal's [WeldBooks](/weldbooks) invoices, with their status and total. You see it when WeldBooks is installed and you may view invoices. |

The more actions menu has **Create invoice** (WeldBooks), **Send for signature** (WeldSign), **Mark as won**, **Mark as lost** and **Delete**.

---

## Win or lose a deal

Choose **Mark as won** or **Mark as lost** in the deal's more actions menu, or drag the card to your Won or Lost stage. Note why in **Win/loss reason** on the **Details** tab, so you can learn from it later.

---

## Invoice a deal

You need WeldBooks for this, and permission to create invoices.

1. Open the deal and choose **Create invoice** in the more actions menu, or on the **Invoices** tab.
2. Choose **What to invoice**: the accepted quote, the products on the deal, or the deal amount as one line. You only see what the deal has.
3. If you have more than one entity, choose **Invoice from**.
4. Click **Create draft** to check the invoice first, or **Create and send** to go straight to the e-mail.

The invoice is made out to the deal's company or person. If they are not in WeldBooks yet, they are added as a customer. Lines without a VAT rate get your default rate, so check them before you send.

When the deal already has an invoice, you see a warning: another invoice bills the customer again.

---

## Manage pipelines

Hover over a pipeline in the sidebar and open its menu:

- **Rename**, **Duplicate**, **Change color** or **Change icon**.
- **Export**: download the pipeline and its stages as a file. **Import** reads such a file back, for example to copy a pipeline to another workspace.
- **Delete**: removes the pipeline. Its deals stay in WeldCRM without a pipeline.

---

## Next steps

- [Record pages](/weldcrm/record-pages)
- [Tasks and notes](/weldcrm/tasks-and-notes)
- [WeldCRM overview](/weldcrm)
