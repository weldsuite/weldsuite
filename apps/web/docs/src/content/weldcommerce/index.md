---
title: WeldCommerce
description: Sell your products through your own online store and by hand, with orders, discount codes and online payments in one place.
---

WeldCommerce is where you sell. You keep your products and categories here, take orders from your online store, from connected shops and by hand, and get paid online through Mollie. WeldStash picks and ships the orders. {% .lead %}

{% figure src="/images/help/weldcommerce-overview.png" alt="The WeldCommerce Overview with the number of products, open orders, orders awaiting fulfilment and unpaid orders, revenue of the last 30 days and recent orders" caption="The Overview counts your products and open orders, adds up the last 30 days and lists the latest orders." /%}

---

## What you can do

- **Sell your catalogue**: products with variants, prices per currency and a VAT category, grouped in categories you fill by hand or by rules.
- **Take orders** from your online store, from Shopify and WooCommerce, or create one by hand for a customer.
- **Give discounts** with codes that take a percentage or an amount off an order, or make shipping free.
- **Get paid** online through your own Mollie account: payment links, payments in your online store and refunds. A paid order gets its invoice in WeldBooks.
- **Build an online store** with a theme, sections, pages and menus, and publish it on a free address or your own domain. Or let your developer upload a shop they built. Published stores aren't served to shoppers on weldsuite.eu yet: see [Online store](/weldcommerce/online-store).
- **Sell to businesses**: B2B channels with buyers per company, spend limits and orders that wait for approval.

WeldCommerce is new and grows with each update. Shipping happens in [WeldStash](/weldstash): an order is picked, packed and shipped there.

---

## Before you start

1. Install WeldCommerce from the **App Store**. See [Install apps](/getting-started/install-apps).
2. Set up a legal entity in [WeldBooks](/weldbooks) and make it the default. WeldCommerce uses it as the seller when it calculates VAT, so you cannot create orders without it.
3. To take payments online, connect Mollie under **Settings** → **Apps** → **WeldCommerce** → **Payments**. See [Orders and payments](/weldcommerce/orders-and-payments).

---

## Where things are

| Sidebar item | What you find there |
| --- | --- |
| **Overview** | Products, open orders, orders awaiting fulfilment and unpaid orders, revenue of the last 30 days per currency, and the most recent orders |
| **Orders** | Every order, with filters, and **New order** |
| **Products** | Your catalogue, the same products WeldStash keeps stock of |
| **Categories** | Groups of products, by hand or by rules |
| **Discounts** | Discount codes and how often they were used |
| **Online store** | One online store per storefront channel: the editor, pages, menus, redirects and publishing |
| **Analytics** | What you sold, what sells best and what was refunded, see [Analytics](/weldcommerce/analytics) |

You only see the items your role allows. Workspace admins change this per role, see [Team and permissions](/settings/team-and-permissions).

---

## One catalogue with WeldStash

WeldCommerce and WeldStash share one product catalogue. A product you add in either app appears in both. WeldCommerce adds what you need to sell it: variants, prices in other currencies, the VAT category and categories. WeldStash keeps the stock per warehouse and ships the orders.

---

## Settings

WeldCommerce's settings are in **Settings** → **Apps** → **WeldCommerce**, in four tabs:

| Tab | What it holds |
| --- | --- |
| **General** | The order number prefix (such as `WC-`), the next order number, and the default currency for new orders and discount codes |
| **Channels** | Your sales channels, each with its audience, currency, selling countries, payment methods, storefront keys and shipping rates |
| **Payments** | The Mollie connection, test mode and, if your plan has one, the transaction fee on online store sales |
| **Online store** | The language, addresses, custom domains, visibility and deployments of each online store |

### Sales channels

A channel is a place where you sell. Create one with **New channel** on the **Channels** tab:

| Field | What it does |
| --- | --- |
| **Type** | **Storefront** for your online store or your own shop code, **Manual** for orders you book by hand. Channels of a connected Shopify or WooCommerce shop are created for you. |
| **Audience** | **Consumers (B2C)** or **Businesses (B2B)** |
| **Currency** | The currency of the channel's prices, orders and shipping rates. It cannot change once the channel has orders. |
| **Prices include VAT** | On for consumer channels, off for business channels |
| **Selling countries** | The countries the channel sells to. EU member states only for now. |
| **Guest checkout** | Lets shoppers order without an account |
| **Payment methods** | **Online payment (Mollie)**, and for business channels **Pay on invoice** |

Open a storefront channel to add **Shipping rates** per zone, with a price and an optional amount above which shipping is free, and **Storefront keys** for a shop your developer builds. Archiving a channel stops its keys at once; orders already placed stay as they are.

---

## Guides

| Guide | What it covers |
| --- | --- |
| [Products and categories](/weldcommerce/products-and-categories) | Variants, prices per currency, VAT categories, manual and automated categories |
| [Orders and payments](/weldcommerce/orders-and-payments) | New orders, order statuses, discount codes, Mollie, payment links, refunds, B2B approval |
| [Online store](/weldcommerce/online-store) | Create a store, edit it, publish it, addresses and domains |

---

## Next steps

- [Products and categories](/weldcommerce/products-and-categories)
- [Orders and payments](/weldcommerce/orders-and-payments)
- [Online store](/weldcommerce/online-store)
- [WeldStash overview](/weldstash)
