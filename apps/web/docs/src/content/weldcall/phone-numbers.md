---
title: Phone numbers
description: Get a phone number for your workspace, register it with the carrier, take calls on it, choose the default number and remove numbers you no longer need.
---

Your workspace calls from its own phone numbers, and customers call you on them. You find, register and pay for them in **Settings** → **Phone Numbers**. {% .lead %}

---

## Open your phone numbers

Open **Settings** and click **Phone Numbers** under **Workspace**. You can also click **Phone Settings** on the WeldCall **History** page.

| Column | What it shows |
| --- | --- |
| **Number** and **Name** | The number and the name you gave it, such as "Sales Line" |
| **Type** and **Country** | **Local**, **National**, **Mobile** or **Toll-Free**, and its country |
| **Status** | Whether the number can be used yet (see below) |
| **Monthly** | What the number costs each month |
| **Emergency calls** | Whether the number is registered for calls to emergency services |

To buy numbers you need access to Phone Numbers. If you don't have it, ask a workspace admin.

---

## Get a number

Click **Buy number** to open **Get a number**. It walks you through up to six steps; the ones a number doesn't need are skipped.

1. **Number**: the available numbers for your workspace's country are listed straight away, each with its monthly price. Change the **Country** or the **Number type**, or narrow local numbers to one **City**, and the list follows. Click the cart next to the one you want: the **Purchase summary** shows what it costs every month and what is **Charged now**. If you can pick an exact number, it's held for you while you finish the steps.
2. **Identity**: the person or company the number is registered to, **Personal** or **Business**. Pick one your workspace already has, or add one.
3. **Address**: the address of that identity. Some countries want it in the same country, area or city as the number.
4. **Documents**: upload what the carrier asks for, as a PDF or image of up to 20 MB. Your file is encrypted in your browser before it's uploaded.
5. **Check**: the carrier checks your details against what the number needs, before you pay. If it finds problems, click **Fix in** to go back to the right step, then **Check again**.
6. **Confirm and pay**: describe what you'll use the number for, give it a name if you like, and click the pay button, which shows the amount charged now, to order the number.

{% callout title="How numbers are paid" %}
Phone numbers are billed with your plan. When you buy one, the rest of your plan's month is charged straight away to your payment method. After that, the number is on your plan's monthly payment and invoice. If the carrier can't deliver the number, you get the money back. Prices exclude VAT.

You need a paid plan and a payment method. If either is missing, or a payment is outstanding, click **Open billing** to sort it out in a new tab; what you filled in is kept.

Calls are paid separately, from your workspace's credits. See [What a call costs](/weldcall#what-a-call-costs).

If WeldSuite gave your workspace its plan for free, or a partner pays for it, numbers are paid from credits you bought instead: the rest of the calendar month when you buy, then the monthly price on the 1st.
{% /callout %}

If you don't see **Buy number**, buying numbers isn't available for your workspace yet. Moving an existing number to WeldSuite (porting) isn't available yet either.

---

## Number status

| Status | What it means |
| --- | --- |
| **Ordering** | Paid. The carrier is setting the number up. |
| **Awaiting verification** | The carrier is checking your identity and address. This can take a few days. |
| **Not submitted** | The verification couldn't be sent. Choose **Submit verification** from the number's menu. |
| **Verification rejected** | The carrier said no. Read the reasons, then choose **Fix and resubmit**. |
| **Paused** | Your plan doesn't pay for the number, and there weren't enough bought credits for the month. No calls until a top-up pays it. |
| **Active** | Ready to use. |

---

## Manage a number

Open the menu at the end of a number's row:

| Action | What it does |
| --- | --- |
| **Set Default** | Makes this the number the dialer picks first. |
| **Settings** | Changes the **Display Name**, a name that makes the number easy to recognise, such as "Support", and picks the member the number is **Assigned to**. |
| **Register for emergency calls** | Registers the number for calls to emergency services, where the number supports it. |
| **Delete** | Removes the number. See below. |

---

## Take calls on a number

Once a number is **Active**, people can call it. You decide what happens in WeldDesk: go to **Settings** → **Apps** → **WeldDesk** → **Phone** and edit the number's route. It can ring your agents in their browser, play a keypad menu, take a voicemail or forward the call to another number. Greetings and menu prompts are recordings you make in your browser or upload. See [Phone channel](/welddesk/phone-channel).

### Assign a number to a member

A number can also belong to one person, without a WeldDesk route:

1. Go to **Settings** → **Phone Numbers**.
2. Open the menu at the end of the number's row and choose **Settings**.
3. Under **Assigned to**, pick a member. **Clear** assigns the number to nobody.
4. Click **Save**.

{% figure src="/images/help/weldcall-assign-number.png" alt="The Edit Phone Number dialog of the Support line number, with its display name and Sophie Janssens picked under Assigned to" caption="The member under Assigned to is rung when someone calls the number." /%}

A call to the number then rings that member in their browser for 25 seconds, and goes to voicemail when they don't answer. It rings them even when **Take calls** is off, because the number is theirs. To answer, the member needs access to WeldDesk and permission to reply to conversations. If the number has a WeldDesk route, the route decides instead. A number without a route that isn't assigned to anyone hangs up.

You need permission to manage phone numbers to assign one.

A call costs a flat 3 credits a minute of talk time once a member answers, from your workspace's balance. A call nobody answers, or that ends in voicemail, costs nothing. A forwarded call is charged at the rate of the country it's forwarded to.

---

## Remove a number

Choose **Delete** and confirm with **Remove Number**. Your workspace can no longer call from it. Releasing a number stops it from renewing; the current month isn't refunded, and the number goes back to the carrier.

---

## Next steps

- [Make calls](/weldcall/make-calls)
- [Call history](/weldcall/call-history)
- [WeldCall overview](/weldcall)
