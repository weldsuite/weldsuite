---
title: Analytics
description: See how much stock came in and went out, how fast you pick, and what stock you hold now, with units in and out, adjustments, pick time, stock value and low stock.
---

**Analytics** in the WeldStash sidebar shows how your warehouses are doing, on one page: how much stock came in and went out, how many corrections you made, how fast your pickers work, and what you hold right now. {% .lead %}

{% figure src="/images/help/weldstash-analytics.png" alt="The WeldStash Analytics page with numbers for units in, units out, stock adjustments, pick lists completed, pick time, stock value and low stock, charts over time and bars per warehouse, adjustment type and picker" caption="Analytics for the last 30 days, compared with the 30 days before." /%}

---

## Open Analytics

Click **Analytics** in the WeldStash sidebar. The page opens on the last 30 days, compared with the 30 days before.

- **Pick a range** with the date button at the top: a preset such as **This month** or **Last quarter**, or a **Custom range**.
- **Compare with previous period** shows how each number changed against the period of the same length just before. Turn it off to see the numbers alone.
- Days follow your workspace's time zone, which the page shows under its title.

The numbers are read when you open the page. **Refresh** reads them again.

---

## What the numbers mean

| Number | What it counts |
| --- | --- |
| **Units in** | The units that came into stock in the range: goods received, returns and increases made by hand. Moving stock between your own warehouses doesn't count. |
| **Units out** | The units that left stock in the range: shipped, damaged or removed. Moving stock between your own warehouses doesn't count. |
| **Stock adjustments** | How many corrections were made by hand (an increase, decrease, correction or damage) or by a cycle count in the range. Goods received, shipped and moved are not corrections. |
| **Pick lists completed** | How many pick lists were finished in the range. |
| **Pick time** | How long a pick list took, from the start of picking to its completion: the median, with the average under it. Shorter is better. |
| **Stock value** | What the stock you hold right now is worth at cost: the item's cost in that warehouse, else the product's cost price. Stock without a cost adds nothing. It shows the state right now and doesn't change with the range. |
| **Low stock items** | The products at or below their low-stock level right now (a product without a level never counts), counted once per warehouse that holds them: the same number as the low-stock card on the WeldStash overview. It doesn't change with the range. |
| **Out of stock items** | The products with nothing on hand right now, counted once per warehouse. It doesn't change with the range. |

Below the numbers, charts show the units in and out day by day. Bars show the numbers per warehouse, the adjustments per type (**Increase**, **Decrease**, **Correction**, **Damage**, **Return**, **Received**, **Shipped** and **Cycle count**) and the pick lists per picker.

---

## Whose stock counts

Everyone who may open **Analytics** sees every warehouse: the numbers don't depend on which warehouses or pick lists you work with. To open Analytics at all, a role needs the WeldStash **Analytics** permission. Roles are set in [Team and permissions](/settings/team-and-permissions).

---

## Next steps

- [Stock levels and adjustments](/weldstash/stock)
- [Pick lists, packing and shipping](/weldstash/pick-lists-and-shipping)
