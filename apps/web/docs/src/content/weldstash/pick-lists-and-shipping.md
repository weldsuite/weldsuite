---
title: Pick lists, packing and shipping
description: Generate pick lists for orders, pack them, print packing slips, create PostNL or DHL Parcel labels, mark orders as shipped and follow each parcel.
---

A pick list tells your warehouse what to collect for an order. Once it is picked, you pack it, create shipping labels if you use a carrier, and mark it as shipped. {% .lead %}

---

## Generate a pick list

1. Open **WeldStash** and choose **Pick lists** in the sidebar.
2. Click **Generate pick list**.
3. Enter the order's ID in **Order ID**.
4. Choose the **Warehouse** to pick from, or leave it on **Default warehouse**.
5. Optionally enter the user to assign it to.
6. Click **Generate pick list**.

WeldStash lists the order's items and sets the stock aside for them: it moves from available to allocated on the [Stock](/weldstash/stock) page until the order ships.

The **Pick lists** page shows each list's number, status, progress (items picked out of the total), assignee and number of orders. Click a list to see its items. While a list is not started yet, you can assign it to someone from its panel with **Assign**.

{% callout title="Picking" %}
WeldStash has no screen for confirming picked items yet. When every item on a list is picked, its status becomes **Completed** and it moves to **Packing**.
{% /callout %}

---

## Pack and ship

The **Packing** page lists the pick lists that are picked or packed.

1. Click **Pack** on a picked list.
2. Click **Print packing slip** to print the slip that goes in the box.
3. If you ship with PostNL or DHL Parcel, click **Create labels**. See [Create shipping labels](#create-shipping-labels).
4. Click **Mark as shipped** and confirm.

Marking a list as shipped takes the picked stock out of the warehouse and marks the order as shipped. You don't need a carrier for this: if you ship another way, skip the labels and mark the list as shipped.

---

## Connect a carrier

To create labels, connect a carrier account first. You need permission to manage carriers; ask a workspace admin if you don't see **Carriers**.

1. Go to **Settings** → **Apps** → **WeldStash** and find **Carriers**.
2. Click **Connect carrier**.
3. Choose the **Carrier**: PostNL or DHL Parcel.
4. Choose the **Contract**, where you are offered a choice:
   - **Own contract**: use your own account with the carrier. The carrier bills you. Enter the **Credentials** from your carrier account, such as the API key and customer number.
   - **WeldSuite contract**: use WeldSuite's contract with the carrier, without an account of your own. Each label is paid from your workspace's credit balance.
5. Choose the **Label format**: **PDF, A6**, **PDF, A4** or **ZPL (thermal printer)**.
6. Optionally fill in a **Sender address** and a **Return address**. Leave them empty to use the warehouse address.
7. Switch on **Use as the default carrier** if this is the carrier you use most.
8. Click **Save carrier**. WeldSuite tests the credentials with the carrier before saving.

Switch on **Sandbox** to create test labels that are not delivered. From a carrier's row menu you can **Edit** it, **Test connection**, **Make default** or **Delete** it. Labels that already exist keep working after you remove a carrier.

---

## Create shipping labels

Click **Create labels** on a packed list on the **Packing** page, or in the **Shipping** section of the pick list's panel.

1. Choose the **Carrier** and the carrier's **Product** for this destination.
2. Under **Pieces**, enter the **Weight (kg)** of each box. Dimensions are optional. Use **Add piece** for each extra box.
3. Under **Options**, tick what you need. The carrier's product decides which options you see, such as **Signature on delivery**, **Age check**, **Do not deliver to neighbours**, **Evening delivery**, **Saturday delivery**, **Insurance** or **Mailbox parcel**.
4. To deliver to a pickup point, choose a product that delivers to a service point. A **Service point** section appears: pick one near the recipient with **Find service points**.
5. Tick **Include a return label** to print a return label with it, if the product offers one.
6. Check the **Recipient** address.
7. If the parcel leaves the EU, fill in **Customs**: the **Content**, the **Invoice number**, the **Currency** and each item with its **Description**, **Quantity**, **Value**, **Weight (g)**, **HS code** and **Origin country**.
8. Click **Create labels**.

On the WeldSuite contract, the **Price** in credits shows before you create the labels and is taken from your credit balance when they are created.

When the labels are ready, you see the tracking number of each parcel. **Print** or **Download** the labels, the return label and any customs document. Then click **Mark as shipped**.

Made a mistake? Click **Void labels** to cancel them and create new ones. On the WeldSuite contract the credits are refunded. Labels can no longer be voided once the list is shipped.

---

## Follow your shipments

The **Shipments** page lists every parcel with a label, with its status, tracking number, carrier, recipient, order and dates. Search by tracking number, order or recipient, and filter by **Status**.

| Status | What it means |
| --- | --- |
| **Label created** | The label exists; the parcel has not been handed to the carrier yet |
| **Shipped**, **In transit** | The carrier has the parcel |
| **At service point** | Waiting for the recipient at a pickup point |
| **Delivered** | The recipient has it |
| **Problem** | The carrier reported an issue |
| **Returned**, **Cancelled** | The parcel came back, or the label was cancelled |

WeldStash checks the carrier for tracking updates by itself. Click a parcel to see its tracking history and documents. Use **Refresh tracking** to check right away, and **Create return label** when a customer sends something back. Return parcels are marked **Return**.

---

## Next steps

- [Stock levels and adjustments](/weldstash/stock)
- [Products, suppliers and warehouses](/weldstash/products)
- [WeldStash overview](/weldstash)
