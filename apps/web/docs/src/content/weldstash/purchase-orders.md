---
title: Purchase orders and receiving
description: Order stock from a supplier with a purchase order, follow it from draft to received, and book the goods into a warehouse when they arrive.
---

A purchase order is what you order from a supplier. When the goods arrive, you receive them on the order and WeldStash adds them to the warehouse's stock. {% .lead %}

---

## Create a purchase order

1. Open **WeldStash** and go to **Buying** → **On its way**.
2. Click **New purchase order**.
3. Choose the **Supplier**.
4. Choose where the goods go in **Deliver to warehouse**. You need a warehouse to receive the goods later.
5. Optionally fill in the **Expected date**, **Currency**, **Payment terms**, **Shipping**, **Discount**, **Notes for the supplier** and **Internal notes**.
6. Click **Create order**. The order opens as a **Draft**.

**Buying** can also create draft orders for you, one per supplier. See [Buying and replenishment](/weldstash/replenishment).

---

## Add lines

On a draft order, open the **Lines** tab and click **Add line**.

1. Search for the **Product**, or choose **Custom line (no product)** for something that isn't in your catalogue.
2. Check the **Description** and **SKU**.
3. Enter the **Quantity** and **Unit price**, and a **Discount %** and **Tax %** if they apply.
4. Click **Add line**.

The order's subtotal, tax, shipping, discount and total update as you go. To change or remove a line, use **Edit line** or **Delete line** on its row. Lines can only be changed while the order is a draft.

---

## Move the order along

The buttons at the top of the order change with its status.

| Status | What it means | What you can do next |
| --- | --- | --- |
| **Draft** | Being prepared | **Edit**, change lines, **Approve**, cancel or delete |
| **Approved** | Ready to send to the supplier | **Mark as ordered**, **Receive goods**, **Edit** or cancel |
| **Ordered** | Sent to the supplier | **Receive goods** or cancel |
| **Partly received** | Some goods have arrived | **Receive goods** or close |
| **Received** | Everything has arrived | Close |
| **Closed** | Finished | Nothing; the order is kept for reference |
| **Cancelled** | Will not be delivered | Delete |

**Mark as ordered** records that you sent the order: it asks for the **Order date** and the **Expected date**. Sending the order to the supplier happens outside WeldStash, for example by email.

**Cancel order**, **Close order** and **Delete** are under **More actions**:

- **Cancel order** works as long as nothing has been received on the order. A cancelled order cannot be ordered again.
- **Close order** finishes an order that is partly or fully received. Anything still outstanding will not be received on it.
- **Delete** removes a draft or cancelled order and its lines.

---

## Receive goods

### With a photo of the packing slip

On the day a delivery is expected, **Today** shows it with the button **Receive it**. This works well on a phone:

1. Click **Take a photo** and photograph the packing slip, or choose a file.
2. WeldStash reads the slip, finds the order and shows per product what you ordered and what the slip says.
3. Check the numbers against what is in the box and change them where needed.
4. Click **Receive**. What is missing stays open on the order.

{% figure src="/images/help/weldstash-receive.png" alt="Receiving a delivery on a phone, with the number received per product" caption="Check the numbers per product, then receive them all at once." /%}

Reading a slip needs AI. Without it, click **Count them myself** and enter the numbers by hand.

### On the purchase order


1. Open the purchase order and click **Receive goods**.
2. For each line, check **Received**. It starts at what is still to receive; change it to what actually arrived.
3. Enter anything you refuse, such as damaged goods, under **Rejected**. Rejected goods are not added to stock.
4. Leave **Location** on **Default location**, or choose a location if your warehouse has them.
5. For products that track lots or expiry dates, enter the **Lot number** and **Expiry date**.
6. Optionally add **Notes**, then click **Receive**.

WeldStash adds the received quantities to the order's warehouse and sets the status to **Partly received** or **Received**. You can receive a delivery in several parts; each one is listed on the **Receipts** tab with who received it and when.

{% callout title="No warehouse on the order?" %}
Goods can only be received into a warehouse. If the order has none, click **Edit** and choose one under **Deliver to warehouse** first.
{% /callout %}

---

## Find purchase orders

Search the list by PO number, or filter it by **Status**, **Supplier** and **Warehouse**. The list shows each order's supplier, warehouse, status, expected date, number of lines and total.

---

## Orders for a warehouse managed in Odoo

If the order's warehouse is synced from Odoo, the order shows **Managed in Odoo** and offers **Send to Odoo**. This creates a request for quotation in Odoo. From then on Odoo is in charge of the order: you confirm and receive it there, and it can no longer be changed in WeldStash.

---

## Next steps

- [Buying and replenishment](/weldstash/replenishment)
- [Stock levels and counting](/weldstash/stock)
- [Products, suppliers and warehouses](/weldstash/products)
