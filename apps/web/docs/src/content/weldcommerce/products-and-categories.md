---
title: Products and categories
description: Add the products you sell, with variants, prices per currency and a VAT category, and group them into categories.
---

Your products live in one catalogue that WeldCommerce shares with WeldStash. In WeldCommerce you add what you need to sell them: variants, prices in other currencies, the VAT category and categories. {% .lead %}

---

## Add a product

1. Open **WeldCommerce** and go to **Products**.
2. Click **New product**.
3. Fill in the **Name**, and where you have them the **SKU**, **Barcode**, **Description**, **Price**, **Cost price**, **Brand** and **Low stock at**.
4. Choose the **VAT category** (see below) and the **Status**.
5. Click **Create**.

{% video src="/videos/help/weldcommerce-products-and-categories.mp4" poster="/videos/help/weldcommerce-products-and-categories.jpg" title="How to add a product to sell in WeldCommerce" caption="Click New product, enter the name and price, choose the VAT category, and click Create." /%}

The list shows each product's name, SKU, price, number of variants, stock, brand and status. Use the search box at the top to find a product. Click a product to open its panel with the tabs **Details**, **Variants**, **Prices**, **Categories**, **Stock** and **Movements**.

A product you add here also appears in [WeldStash](/weldstash), where its stock is kept per warehouse.

### VAT category

The **VAT category** sets the VAT rate of the product in each country you sell to:

| Category | Rate |
| --- | --- |
| **Standard rate** | The country's standard rate |
| **Reduced rate** | The country's higher reduced rate |
| **Super-reduced rate** | The country's lowest rate |
| **Zero rate (0%)** | No VAT |
| **Exempt (0%)** | Exempt from VAT |

A variant can have its own VAT category or use the product's.

---

## Variants

Use variants when a product comes in sizes, colours or other options.

1. Open the product and go to the **Variants** tab.
2. Click **Add options**.
3. Give each option a name, such as `Size`, and add its values, such as `S`, `M` and `L`. A product can have up to 3 options.
4. Click **Generate variants**.

WeldCommerce makes a variant for every combination of the values, up to 100. When you change the options later with **Edit options**, the variants that already exist are kept.

{% figure src="/images/help/weldcommerce-product-variants.png" alt="The Products list with the panel of Cotton apron, charcoal open on the Variants tab, showing sizes S, M, L and XL with their SKU, barcode, price, status and stock" caption="A product's Variants tab: one variant per size, each with its own SKU, price and stock." /%}

Edit a variant to give it its own **SKU**, **Barcode**, **Price**, **Status** and **VAT category**. Leave the price empty to use the product price. Each SKU and barcode can be used only once in your catalogue.

---

## Prices in other currencies

The base price is the one on the product. A sales channel sells in its own currency, so add a price for every other currency you sell in:

1. Open the product and go to the **Prices** tab.
2. Click **Add a currency** and enter the three-letter currency code, such as `USD`.
3. Enter the **Price** and, if you show a crossed-out price, the **Compare-at price**.
4. Save.

The tab lists the product and each of its variants, so a variant can have its own price per currency too.

---

## Categories

Categories group your products, for example for the menu of your online store or for a discount code.

1. Go to **Categories** and click **New category**.
2. Enter a **Name**. The **Slug** is made from the name if you leave it empty.
3. Choose a **Parent category** to make it a subcategory, or **No parent (top level)**.
4. Choose the **Type**:
   - **Manual**: you choose the products.
   - **Automated**: every product that matches the rules belongs to it.
5. Save.

Turn off **Active** to hide a category from your stores.

### Add products to a manual category

Open the category, go to the **Products** tab and click **Add products**. Pick the products and add them. To take a product out, remove it from the same tab.

### Rules for an automated category

Under **Rules**, choose whether products must match **All rules** or **Any rule**, then add rules of a field, a condition and a value. For example: **Brand** **is equal to** `Acme`, or **Price** **is greater than** `50`.

| Fields | Conditions |
| --- | --- |
| Product name, product type, vendor, brand, SKU, status, tag, price, compare-at price, weight, stock | Is equal to, is not equal to, contains, does not contain, starts with, ends with, is greater than, is less than |

**Matching products** shows which products the rules find before you save. A category can have up to 50 rules. Products of an automated category cannot be added or removed by hand.

A category with subcategories cannot be deleted until you move or delete the subcategories.

---

## Next steps

- [Orders and payments](/weldcommerce/orders-and-payments)
- [Online store](/weldcommerce/online-store)
- [WeldCommerce overview](/weldcommerce)
