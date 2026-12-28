---
title: Stock levels and adjustments
description: See how much of each product is on hand, allocated and available in every warehouse, find low stock, and adjust stock levels.
---

The **Stock** page shows how much of each product every warehouse holds. Stock only changes through adjustments, receipts and shipments, so every change has a record. {% .lead %}

---

## Read the stock list

Open **WeldStash** and choose **Stock** in the sidebar. Each row is one product in one warehouse:

| Column | What it means |
| --- | --- |
| **On hand** | What is physically in the warehouse |
| **Allocated** | What is set aside for pick lists that have not shipped yet |
| **Available** | What is left to sell: on hand minus allocated |

Use the search box to find a product. Click a row to open the product, with its stock per warehouse on the **Stock** tab and its history on the **Movements** tab.

You can't type a new number into the list. To change a level, adjust it as described below, so the change is kept in the product's history.

---

## Find low stock

Every product has a **Low stock at** level, set on the product (5 unless you change it; leave it empty to never count the product as low). A product counts as low on stock in a warehouse when its stock on hand there is at or below that level.

On the WeldStash **Overview**, the **Low-stock items** card shows how many there are. Click it to open the stock list with just those items.

To work out what to order and when, rather than just what is low today, use [replenishment](/weldstash/replenishment).

---

## Adjust stock

Use an adjustment for a stock count, damaged or lost goods, or goods that arrive without a purchase order. To book goods from a supplier against their order, [receive them on the purchase order](/weldstash/purchase-orders#receive-goods) instead.

1. On the **Stock** page, click **Adjust stock**.
2. Choose the **Product** and the **Warehouse**.
3. Enter the **Quantity change**: a positive number adds stock, a negative number removes it. For example, enter `-2` to write off two damaged items.
4. Optionally enter the **Unit cost** and a **Lot number**.
5. Enter a **Reason**, such as "Stock take" or "Damage write-off".
6. Click **Apply**.

WeldStash confirms the change and records it as a movement on the product.

{% callout title="Book your opening stock" %}
When you start with WeldStash, add the stock you already have with one adjustment per product and warehouse, with a reason such as "Opening stock".
{% /callout %}

---

## Warehouses managed in another system

A warehouse synced from Odoo shows **Managed in Odoo**. Its stock is managed in Odoo, so it is not offered in **Adjust stock**. Make the change in Odoo and it comes through to WeldStash.

---

## Next steps

- [Purchase orders and receiving](/weldstash/purchase-orders)
- [Replenishment](/weldstash/replenishment)
- [Products, suppliers and warehouses](/weldstash/products)
