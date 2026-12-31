---
title: Stock levels and counting
description: See how long your stock lasts and what happens next, count bins on a phone, find a better place for products, and adjust stock levels.
---

The **Stock** page shows how much you have of each product, how many days it lasts and what happens next. Stock only changes through counts, adjustments, receipts and shipments, so every change has a record. {% .lead %}

---

## See what needs you first

Open **WeldStash** and choose **Stock** in the sidebar. The tab **Needs you first** lists the products that need attention: sold out, about to run out, or about to expire. **All** shows every product.

| Column | What it means |
| --- | --- |
| **Free** | What is left to sell: on the shelf, minus what is set aside for open orders |
| **Days left** | How many days that lasts at the pace you sell now |
| **What I do** | What happens next: how many to order, what arrives and when, or what expires |

Click a product to look 30 days ahead.

{% figure src="/images/help/weldstash-stock.png" alt="The Stock page with products, free pieces and days left, and the look-ahead of a ceramic bowl set with a chart of the next 30 days" caption="The line shows the expected stock. The dashed line shows what would happen without the order that is on its way." /%}

The panel shows what is on the shelf, what is set aside for open orders and what is on its way, followed by everything that happened to the product. From here you can go to the order, adjust the stock or open the product.

---

## Count your stock

Counting works best on a phone. Go to **Stock** → **Counts**.

1. WeldStash suggests bins to count: the ones you pick from often and have not counted lately. Start one, or start them all.
2. Go to the bin on the screen and enter how many you see. WeldStash does not say what the books expect, so you count with fresh eyes.
3. Go on until every bin is counted.

{% figure src="/images/help/weldstash-count.png" alt="Counting on a phone: how many do you see in bin A-02-3, with a number pad" caption="Counting on a phone. The expected number is never shown." /%}

A count changes your stock:

- When the count matches the books, nothing changes.
- A small difference is booked at once, up to the amount you set under [What I may do](/weldstash/today#decide-what-weldstash-may-do). You can undo it under **Done for you**.
- Any other difference becomes a [question](/weldstash/today#answer-the-questions): write it off, or count again first.

Stock of a product that expires is counted per lot.

---

## See your warehouse as a map

**Warehouse** draws your bins by aisle, rack and shelf. The darker a bin, the more often it was picked from this month. The numbers show the walk of the current picking round. Click a bin to see what is in it and when it was last counted.

{% figure src="/images/help/weldstash-warehouse.png" alt="A map of a warehouse with three aisles, the bins coloured by how often they are picked, and a suggestion to move a product closer to the packing table" caption="A product that is picked often stands far from the packing table, so WeldStash suggests a better bin." /%}

When a product that is picked often stands far away, WeldStash suggests a free bin that is closer. Move the goods first, then press **Yes, I moved them**: the stock moves to the new bin. The **Bins** tab shows the same as a list. Bins without an aisle are listed under the map.

---

## Read the stock per warehouse

The tab **Per location** lists each product in each warehouse:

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

To work out what to order and when, rather than just what is low today, use [Buying](/weldstash/replenishment).

---

## Adjust stock

Use an adjustment for damaged or lost goods, or goods that arrive without a purchase order. To book goods from a supplier against their order, [receive them on the purchase order](/weldstash/purchase-orders#receive-goods) instead.

1. On the **Stock** page, open the tab **Per location** and click **Adjust stock**. You can also click **Adjust stock** in the panel of a product.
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
- [Buying and replenishment](/weldstash/replenishment)
- [Products, suppliers and warehouses](/weldstash/products)
