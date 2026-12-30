---
title: Picking, packing and shipping
description: Pick several orders in one round with your phone, pack them with every item checked, print packing slips, create PostNL or DHL Parcel labels, mark orders as shipped and follow each parcel.
screenshots_todo:
  - file: weldstash-picking-screen.png
    shows: The picking screen of a pick list in progress, with the scan field on top, two line cards (location, product, SKU, quantity, Mark picked, Short pick and Skip line) and the Complete pick list button at the bottom
---

WeldStash turns your paid orders into picking rounds. You walk a round with your phone, pack the orders at the packing station, create shipping labels if you use a carrier, and mark them as shipped. {% .lead %}

---

## Pick a round

Open **WeldStash** and choose **Shipping** in the sidebar. The tab **To pick** shows the rounds that are ready: orders that go well together, in the order of the shortest walk.

{% figure src="/images/help/weldstash-shipping.png" alt="The Shipping page with three picking rounds, their orders and boxes, and the orders that were left out with the reason" caption="Three rounds, and on the right the orders that cannot go out yet." /%}

**What I left out** lists orders that cannot go out yet and why: not paid, waiting for approval, not enough stock, or an address that is not complete.

1. Click **Start this round**. On a phone the round opens as one stop at a time.
2. Go to the bin on the screen and take the number shown. The screen says how many go in which box.
3. Scan the bin or the product with a barcode scanner, or press **I took them**.
4. Not enough in the bin? Press **Not enough** and enter how many you could take. The rest of the stock set aside is released.
5. After the last stop the orders go to the packing station.

{% figure src="/images/help/weldstash-round.png" alt="A picking round on a phone: go to bin A-02-3, take three linen tea towels, one for box 1 and two for box 2" caption="One stop of a round on a phone. A scanner that types like a keyboard works in the scan field." /%}

---

## Pack an order

The tab **To pack** is the packing station. It takes the orders in turn.

{% figure src="/images/help/weldstash-packing.png" alt="The packing station with the items of an order, a scan field, the suggested box and the address" caption="WeldStash suggests the smallest box that fits. Scan every item to finish." /%}

1. Scan each item, or press **It is in** when it has no barcode. Breakable items say so.
2. Take the box WeldStash suggests, or choose another one.
3. Press **Close the box** when everything is in.
4. Print the packing slip and, with a carrier, create the labels. See [Create shipping labels](#create-shipping-labels).
5. Mark the order as shipped. This takes the stock out of the warehouse.

WeldStash can only suggest a box when your products and packages have sizes. **All packing lists** opens the list of all orders to pack.

---

## Work with pick lists

A round is made of pick lists, one per order. You can also make and pick them yourself.

### Generate a pick list

1. Open **WeldStash** and go to **Shipping** → **Pick lists**.
2. Click **Generate pick list**.
3. Under **Order**, choose the order. The list shows the [WeldCommerce](/weldcommerce) orders that still have something to pick; search it by order number or customer.
4. Choose the **Warehouse** to pick from, or leave it on **Default warehouse**.
5. Optionally choose who to assign it to under **Assign to**.
6. Click **Generate pick list**.

You can also open an order in WeldCommerce and click **Create pick list**, which fills in the order for you.

WeldStash lists the order's items and sets the stock aside for them: it moves from available to allocated on the [Stock](/weldstash/stock) page until the order ships.

The **Pick lists** page shows each list's number, status, progress (items picked out of the total), assignee and number of orders. Click a list to see its items. While a list is not started yet, you can assign it to someone from its panel: choose a member and click **Assign**.

### Pick the items of one list

Open a pick list that is **Pending**, **Assigned** or **In progress** and click **Start picking** (it says **Continue picking** once picking has begun). You find the button in the list's row on the **Pick lists** page and in its panel. The picking screen opens and starts the list.

Each line shows where the item is (its **Location**), the product, its **SKU** and how many to take. Lines are in walking order. The screen works on a handheld scanner or phone as well as on a keyboard.

- **Scan:** click the **Scan a product** field, scan the barcode (or type the SKU) and press Enter. Each scan counts one unit on the matching line, and a message under the field says what was counted, or that no open line matches the code. When the count reaches the quantity asked, the line is picked.
- **Mark picked:** takes the whole quantity of a line without scanning. This needs the line's SKU; without one, scan the barcode instead.
- **Short pick:** use the **+** and **−** buttons (or type) to set the quantity you found, then click **Short pick**. The rest of the stock set aside for the line is released.
- **Skip line:** picks nothing for the line and releases its stock. Use it when the item cannot be found.

A line you pick, pick short or skip is done and cannot be changed on this screen. A bar at the bottom shows how many lines are done. When every line is picked, short or skipped, click **Complete pick list**. The list becomes **Completed** and you go to **Packing**.

### Pack and ship from the list

**All packing lists**, on the tab **To pack**, lists the pick lists that are completed or packed.

1. Click **Pack** on a completed list.
2. Click **Print packing slip** to print the slip that goes in the box.
3. If you ship with PostNL or DHL Parcel, click **Create labels**. See [Create shipping labels](#create-shipping-labels).
4. Click **Mark as shipped** and confirm.

Marking a list as shipped takes the picked stock out of the warehouse, marks the order as shipped and ships any labelled parcels with it. You don't need a carrier for this: if you ship another way, skip the labels and mark the list as shipped.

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

Click **Create labels** on a packed list under **All packing lists**, or in the **Shipping** section of the pick list's panel.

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

The tab **Sent** lists every parcel with a label, with its status, tracking number, carrier, recipient, order and dates. Search by tracking number, order or recipient, and filter by **Status**.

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

- [Stock levels and counting](/weldstash/stock)
- [Products, suppliers and warehouses](/weldstash/products)
- [WeldStash overview](/weldstash)
