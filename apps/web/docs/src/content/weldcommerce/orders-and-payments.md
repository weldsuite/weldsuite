---
title: Orders and payments
description: Create and follow orders, give discount codes, take payments through Mollie, refund them, and approve the orders of business customers.
---

Every order lands in **Orders**: from your online store, from a connected Shopify or WooCommerce shop, from an email you paste, or created by hand. From an order you take the payment, follow its status and see its fulfilment in WeldStash. {% .lead %}

---

## See what happens with each order

Open **WeldCommerce** and go to **Orders**. The tabs show the orders that are **Open**, the ones that wait for you, the ones that are **Done**, and **Everything**. The column **What happens now** says where each order is, such as **In picking round 12** or **Waits for the payment**.

The orders that are stuck come with a question at the bottom of the page. See [Today and questions](/weldcommerce/today#answer-the-questions-about-orders).

---

## Find an order

Click **All columns and filters** on the **Orders** page. Search by order number, customer or reference, and narrow the list with the filters for **Status**, **Payment**, **Fulfilment**, **Approval**, **Source**, **Channel** and a date range. **Clear filters** shows everything again.

Click an order to open its panel. It shows the status, the payment and fulfilment, the items, the totals and VAT, the addresses and the notes. The **Payments** section lists every online payment attempt and refund.

The **Source** tells you where an order came from: **Manual**, **Storefront**, **Shopify**, **WooCommerce** or **Picqer**. Orders from Shopify and WooCommerce arrive once the shop is connected under **Settings** → **Integrations**, see [Integrations](/settings/integrations).

---

## Make an order from an email

A customer sent their order by email, as a PDF or as a photo? You don't have to type it over.

1. Go to **Orders** and click **Paste an order or email**.
2. Paste the text, or drop a PDF or photo of at most 10 MB, and click **Read it**.
3. WeldCommerce fills in the customer, the products, the numbers and the prices next to what they sent. It asks when it is not sure which customer or product is meant.
4. Change what is wrong, or say it, such as "10% off the bowls".
5. Click **Place the order**. It becomes a confirmed order, and VAT and delivery are worked out.

{% figure src="/images/help/weldcommerce-order-from-email.png" alt="An order read from an email: what the customer wrote on one side, and the customer, products, numbers and prices on the other" caption="The email on one side, the order it becomes on the other." /%}

Nothing is saved until you place the order. This needs AI in your workspace.

---

## Create an order by hand

1. Go to **Orders** and click **New order**.
2. Under **Customer**, choose a company or a contact from WeldCRM, or type the **Customer name**, **Email** and **Phone**.
3. Under **Items**, click **Add product** to pick a product or variant, or **Add free line** for something that is not in your catalogue. Set the quantity of each line. Leave the **Unit price** empty to use the catalogue price, or enter another one. A free line needs a description and a price.
4. Under **Discount and shipping**, enter a **Discount code** and the **Shipping** amount you charge, if any.
5. Under **VAT**, choose whether **Prices include VAT**. For a business in another EU country, enter the **Buyer VAT number**: a valid number means no VAT is charged (reverse charge).
6. Fill in the **Billing address** and the **Shipping address**. **Use as shipping address** copies the billing address.
7. Add a **Customer reference** (the buyer's purchase order number) and notes. The **Internal note** is only for your team.
8. Turn on **Confirm the order straight away** if you don't want it to wait as pending.
9. Click **Create order**.

The **Order total** on the side updates as you type and tells you when a discount code cannot be used.

{% callout title="VAT is calculated for you" %}
WeldCommerce calculates the VAT from the country of the shipping address, or else the billing address, and the VAT category of each product. The seller is the default legal entity in WeldBooks, so set one up before you create orders. The order panel explains which rule applied, such as a domestic sale, a One-Stop Shop sale or reverse charge. **Recalculate VAT** runs the calculation again while the order can still be edited.
{% /callout %}

---

## Order statuses

| Status | Meaning |
| --- | --- |
| **Pending** | Created but not confirmed yet |
| **Confirmed** | Accepted |
| **Processing** | Being prepared |
| **Completed** | Done |
| **Cancelled** | Cancelled; it cannot be reopened |

Move an order on with the button in its panel: **Confirm order**, **Start processing** and **Mark as completed**. The payment status (**Unpaid**, **Paid**, **On invoice**, **Partially refunded**, **Refunded**, **Failed**) and the fulfilment status (**Unfulfilled**, **Partially fulfilled**, **Fulfilled**) are kept apart. Fulfilment is recorded in [WeldStash](/weldstash) when the order is picked and shipped. With WeldStash installed, **Create pick list** in the order panel starts that: see [Picking, packing and shipping](/weldstash/pick-lists-and-shipping).

### Change or cancel an order

- **Edit order** changes the order. Once it is paid, has fulfilled items or is finished, only the addresses, the reference and the notes can still change.
- **Mark as paid** records a payment that arrived another way, such as a bank transfer, with the date, method and reference.
- **Cancel order** cancels it with an optional reason. Its discount code can then be used again. An order with fulfilled items cannot be cancelled.

---

## Offers

**Offers** suggests what to do with stock that will expire, stands still, or is more than you sell.

{% figure src="/images/help/weldcommerce-offers.png" alt="An idea for an offer: what happens without one, and with 10, 15 or 25 percent off, with what each earns" caption="Each choice shows how many pieces you would sell and what you would earn." /%}

1. Open **Offers** and choose an idea on the tab **Ideas**.
2. Compare the choices: doing nothing, or one of the percentages. For each you see how many you would sell, how many are left and what it earns. The best one is marked.
3. Click **Start the offer**, choose **Another percentage**, or **Not now**.

The expected numbers come from how the product sells now and, where there was one, from an earlier offer. They are an estimate. An offer is a discount code that customers enter at checkout, and it stops by itself on the date shown. **Running** and **Past** show how your offers do.

---

## Discount codes

1. Go to **Offers** → **Codes** and click **New offer**.
2. Enter a **Name** and the **Code** customers type. Codes have no spaces, and capital letters don't matter.
3. Choose the **Type**: **Percentage**, **Fixed amount** or **Free shipping**. For an amount, set the **Currency**. **Maximum discount** caps what the code takes off one order.
4. Under **Conditions**, choose what it **Applies to**: **Everything on the order**, **Specific products** or **Specific categories**, and set a **Minimum order amount** or **Minimum quantity** if you want one.
5. Under **Limits and dates**, set the **Total uses**, the **Uses per customer** and the **Starts** and **Ends** dates. Leave a limit empty for no limit.
6. Set the **Status** to **Active** and save.

The list shows how often each code was used and whether it is **Active**, **Scheduled**, **Draft**, **Expired**, **Used up** or **Archived**. Open a code and go to **Redemptions** to see the orders that used it.

---

## Take payments with Mollie

Online payments go through your own Mollie account. The money goes straight to you.

### Connect Mollie

1. Open **Settings** → **Apps** → **WeldCommerce** and go to the **Payments** tab.
2. Click **Connect with Mollie** and sign in at Mollie, or click **Use an API key** and paste a key from your Mollie dashboard. A key that starts with `test_` is in test mode, one that starts with `live_` takes real payments.
3. Choose the **Mollie profile** payments are created in.

Use **Test mode** to try everything without moving money. If Mollie asks you to reconnect, the tab says so and online payments stop until you do. **Disconnect** stops online payments and payment links; payments already made stay on their orders.

Your shoppers can pay with the methods your Mollie account offers, such as iDEAL, card, Bancontact, PayPal, Apple Pay and bank transfer.

{% callout title="Transaction fee" %}
If your plan has a fee on online store sales, the **Payments** tab shows the rate and how it is paid: taken by Mollie from each storefront payment when you connected with Mollie, or from your workspace tokens when you use an API key.
{% /callout %}

### Send a payment link

1. Open the order and click **Payment link**.
2. Click **Create link**, then **Copy** it and send it to the customer.

The customer pays the outstanding amount through Mollie. The order is marked as paid when Mollie confirms the payment. An order that already has an open link shows it again; **Create a new link** replaces it.

### Refund an order

1. Open the order and click **Refund**.
2. Enter the **Amount**, up to what can still be refunded, and a reason if you want.
3. Click **Refund**.

The money goes back to the payment method the customer used. The refund appears under **Payments** on the order.

### Invoices and credit notes

When Mollie confirms a payment, WeldCommerce creates the invoice in [WeldBooks](/weldbooks) with the payment recorded. A refund gets a credit note. If the invoice could not be created, the order says why; the payment itself is safe. Click **Create invoice** to try again.

---

## Sell to businesses

On a channel for **Businesses (B2B)**, customers order as a company.

### Buyers

Open a company in [WeldCRM](/weldcrm) and go to the **Buyers** tab. Click **Invite buyer** and enter the person's email address and name. Choose a **Role**:

| Role | Can do |
| --- | --- |
| **Buyer** | Place orders |
| **Approver** | Place orders and approve the company's orders |
| **Admin** | Also manage the company's buyers |

Set a **Spend limit per order** if you want orders above an amount to wait for approval. **Send the invitation now** emails the buyer a link to sign in.

On the same tab, the **Approval threshold** makes every order of the company above that amount wait for approval.

### Approve an order

An order above a limit shows **Awaiting approval**. It is not released to the warehouse, invoiced or paid until it is approved. An approver of the company can approve it, and so can you from the order panel:

- **Approve** releases the order and tells the buyer.
- **Reject** cancels it and tells the buyer. Add a comment to say why. This cannot be undone.

---

## Next steps

- [Online store](/weldcommerce/online-store)
- [Products and categories](/weldcommerce/products-and-categories)
- [WeldStash overview](/weldstash)
- [WeldCommerce overview](/weldcommerce)
