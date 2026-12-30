---
title: Buying and replenishment
description: Let WeldStash forecast demand per product and warehouse, see what to reorder before it runs out, and turn the suggestions into draft purchase orders.
---

WeldStash looks at how fast each product sells in each warehouse, works out when it runs out, and suggests what to order from which supplier. You check the list and turn it into draft purchase orders. Nothing is ordered automatically. {% .lead %}

---

## Order what runs out

Open **WeldStash** and choose **Buying** in the sidebar. The tab **To order** lists what needs an order, per supplier: how much you have, how much you sell a day, when it runs out, how many to order and why.

{% figure src="/images/help/weldstash-buying.png" alt="The Buying page with suggested orders per supplier, quantities you can change, products without a supplier and a question about buying from another supplier" caption="Suggested orders per supplier. Every quantity can be changed." /%}

1. Change a quantity where you know better.
2. When another supplier is cheaper or faster, WeldStash asks whether to buy there this time. The price difference and the delivery time are in the question.
3. Press **Yes, make the orders**. WeldStash saves one draft order per supplier. Nothing is sent to a supplier: open the drafts to check and send them.

- **No supplier yet** lists products WeldStash cannot order because nobody sells them to you yet. Click **Set a supplier**.
- **Can wait** lists products with enough stock, and when they come up.
- **Says 7 days, takes 10** next to a supplier compares what they promise with how long their last deliveries took.

**On its way** shows your [purchase orders](/weldstash/purchase-orders), and **All suggestions** opens the full reorder list described below.

---

## Turn on replenishment

1. Open **WeldStash** and go to **Buying** → **All suggestions**.
2. Click **Turn on replenishment**.

The first calculation starts right away, and after that it runs every night. Only someone who can manage inventory can turn it on; everyone else sees a message to ask them.

For good suggestions, make sure that:

- your products have at least one supplier, with a lead time (see [Link a supplier to a product](/weldstash/products#link-a-supplier-to-a-product)), and
- there is sales history: orders in WeldSuite, or past sales you [import from a CSV file](#import-sales-history).

---

## The reorder list

The **Reorder** tab lists the items that need ordering, grouped by supplier. An item is one product in one warehouse.

| Urgency | What it means |
| --- | --- |
| **Out of stock** | Nothing is available |
| **Order now** | It runs out within the supplier's lead time |
| **Soon** | It runs out before your next review period ends |

For each item you see what is available and incoming, how much sells per day, the days of cover left, when it runs out, the reorder point and the suggested quantity under **Order**. Narrow the list with the search box and the supplier, warehouse, urgency and confidence filters.

To create orders:

1. Change a quantity under **Order** where you know better. A hint shows the supplier's minimum or pack size.
2. Select the items you want to order, or select all items of a supplier at once.
3. Click **Create draft purchase orders**.
4. Check the summary and click **Create orders**.

WeldStash creates one draft purchase order per supplier and warehouse. Items without a supplier, or with a quantity of 0, are skipped and listed. Open the drafts with **View purchase orders** to check and approve them; see [Purchase orders and receiving](/weldstash/purchase-orders).

If you don't want to order an item yet, choose **Snooze for 7 days** or **Snooze for 30 days** from its row menu.

---

## All items

The **All items** tab lists every item, including those with nothing to order, overstock, and items you snoozed or that are already on a draft order. Filter by supplier, warehouse, urgency, confidence and status, and sort by when items run out, days of cover, suggestion size or name. Use **Restore** to bring a snoozed item back.

**Confidence** tells you how much history a forecast is built on: **Good**, **Low** or **No history**. Items with little history get less reliable suggestions. Import past sales, or give them a min/max rule.

---

## Why an item is suggested

Click an item to open its panel. **Why this suggestion** explains the numbers in plain words: the lead time, the sales per day, the safety stock, your stock position (on hand, minus reserved, plus incoming) and the quantity that brings you back up. **Demand per week** shows past sales next to the forecast.

---

## Reorder rules

Each item's panel has a **Reorder rule**. Choose a **Method**:

| Method | What it does |
| --- | --- |
| **Automatic** | The forecast sets the reorder point. This is the default. |
| **Min / max** | Order up to the **Maximum** when the stock position drops to the **Minimum**, without a forecast |
| **Off** | Never suggest orders for this item |

You can also override the **Service level %**, **Review period (days)**, **Lead time (days)** and the **Supplier** for the item. Leave a field empty to use the default. Click **Save rule**, or **Back to automatic** to remove the rule.

---

## Settings

Replenishment's settings are in **Settings** → **Apps** → **WeldStash**. You can also open them with **Settings** on the Replenishment page.

| Setting | What it does |
| --- | --- |
| **Replenishment** | Turns the nightly calculation and the Replenishment page on or off |
| **Service level** | How often you want an item in stock when a customer orders. Higher means more safety stock. |
| **Review period** | How often you place orders. Items are also ordered if they would run out before the next review. |
| **Look back** | How much sales history the forecast reads |
| **Default lead time** | Used when neither the product supplier nor the supplier has a lead time |
| **Warehouse for sales without a pick list** | Where an order without a pick list counts as demand |
| **Imported history stops on** | Imported sales count before this date and orders from it on, so sales are not counted twice |
| **Nightly calculation** | The hour (UTC) the calculation starts |

Click **Save settings**. To run the calculation now instead of waiting for the night, click **Recalculate now** on the Replenishment page.

---

## Import sales history

If you used another system before WeldSuite, import your past sales so the forecast has history from day one.

1. Go to **Settings** → **Apps** → **WeldStash** and click **Import CSV** under **Sales history**.
2. Choose a CSV file with one sale per row. It needs a date, a SKU and a quantity. Comma, semicolon and tab separated files all work.
3. Match the columns: **Date**, **SKU** and **Quantity**, and optionally **Warehouse code** and **Reference**. Pick the **Date format** if the automatic one is wrong.
4. Click the upload button, which shows how many rows are ready. WeldStash then shows how many rows matched a product and lists the SKUs it did not find.
5. Click **Finish import**, or **Discard** to start over.

If your first order in WeldSuite falls inside the imported period, WeldStash offers to stop the imported history on that date so no sale is counted twice. The import counts from the next calculation. To remove an import, use **Delete import** in the list.

---

## Next steps

- [Purchase orders and receiving](/weldstash/purchase-orders)
- [Products, suppliers and warehouses](/weldstash/products)
- [WeldStash overview](/weldstash)
