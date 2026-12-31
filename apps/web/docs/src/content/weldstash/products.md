---
title: Products, suppliers and warehouses
description: Build your product catalogue, record your suppliers and the terms they sell each product on, and set up your warehouses.
---

Products, suppliers and warehouses are the records everything else in WeldStash builds on. Set them up first. {% .lead %}

---

## Add a product

1. Open **WeldStash** and go to **Stock** → **Products**.
2. Click **New product**.
3. Fill in the fields you need. Only **Name** is required.
4. Click **Create**.

{% video src="/videos/help/weldstash-products.mp4" poster="/videos/help/weldstash-products.jpg" title="How to add a product in WeldStash" caption="Click New product, enter the name, prices and low stock level, and click Create." /%}

{% figure src="/images/help/weldstash-new-product.png" alt="The New product form with Name, SKU, Barcode, Price, Cost price, Currency, Brand, Low stock at, Status, Description and Images" caption="A new product. Only the name is required; the currency starts as your main legal entity's, or euro without one." /%}

| Field | What it is for |
| --- | --- |
| **Name** | The product name your team and your customers see |
| **SKU** | Your own article code. The sales history import matches products on it. |
| **Barcode** | The EAN or other barcode on the product |
| **Price** and **Cost price** | What you sell it for and what it costs you |
| **Currency** | A three-letter code such as `EUR`. A new product starts in your main legal entity's currency, or in euro when you have no legal entity. |
| **Brand** | The brand name |
| **Low stock at** | The quantity at which the product counts as low on stock. It starts at 5. |
| **Status** | **Active**, **Draft** or **Inactive** |
| **Description** | A longer text about the product |
| **Images** | Up to 20 images. The first one becomes the featured image; use **Make featured** to pick another. Add alt text to each image for accessibility. |

If one of your legal entities is in the United States, the form also has a **Sales tax** section. Turn off **Taxable** for a product that is never taxed, or choose a **Tax code** so WeldBooks invoices work out US sales tax correctly.

{% callout title="One catalogue for WeldStash and WeldCommerce" %}
WeldStash and [WeldCommerce](/weldcommerce) share the same products. A product you add or change in one app appears in the other.
{% /callout %}

---

## Find and change products

{% figure src="/images/help/weldstash-products.png" alt="The products of WeldStash with SKU, stock, low-stock level and status" caption="Your product catalogue. Stock at or below its low-stock level is shown in orange." /%}

The **Products** list shows each product's name, SKU, stock, low-stock level and whether its stock is tracked. Use the search box at the top to find one.

- **Click a product** to open its panel.
- **Edit** or **Delete** a product from the menu at the end of its row.

The product panel has these tabs:

| Tab | What it shows |
| --- | --- |
| **Details** | The product's fields, images and description |
| **Stock** | Available and on-hand stock per warehouse |
| **Suppliers** | The suppliers that sell this product, with their terms |
| **Movements** | Every change to the product's stock |

A product whose stock is not tracked shows **Not tracked**.

---

## Add a supplier

1. Go to **Buying** → **Suppliers**.
2. Click **New supplier**.
3. Enter the **Name** and, if you like, a **Code**, **Contact**, **Lead time (days)**, **Email**, **Phone**, **City**, **Country** and **Description**.
4. Click **Create**.

The supplier's **Lead time (days)** is the number of days between ordering and delivery. Replenishment uses it when a product has no lead time of its own.

---

## Link a supplier to a product

A product supplier records where you buy a product, at what price and how fast it arrives. [Buying and replenishment](/weldstash/replenishment) needs it to suggest orders.

1. Open the product and go to the **Suppliers** tab. You can also open a supplier and use its **Products** tab.
2. Click **Add supplier** (or **Add product** on a supplier).
3. Fill in the terms:
   - **Supplier SKU** and **Supplier product name**: how the supplier calls the product.
   - **Unit cost** and **Currency**: what you pay per unit.
   - **Lead time (days)**: leave it empty to use the supplier's default.
   - **Minimum order quantity**: the least the supplier accepts.
   - **Order multiple**: quantities round up to a multiple of this, such as a case size.
4. Click **Link supplier**.

When a product has more than one supplier, mark one as **Preferred** with **Make preferred**. Orders for the product go to its preferred supplier.

---

## Add a warehouse

1. Go to **Warehouse** → **Warehouses**.
2. Click **New warehouse**.
3. Enter the **Name** and, if you like, a **Code**, **Address**, **City**, **Postal code**, **Country**, **Contact** and **Description**.
4. Switch on **Default** for the warehouse you use most. A pick list uses it when you don't choose a warehouse.
5. Click **Create**.

Click a warehouse to see its details and the stock it holds. A warehouse address is also the sender address on shipping labels, unless the carrier account has its own.

---

## Next steps

- [Stock levels and counting](/weldstash/stock)
- [Purchase orders and receiving](/weldstash/purchase-orders)
- [WeldStash overview](/weldstash)
