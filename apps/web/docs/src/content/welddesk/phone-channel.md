---
title: Phone channel
description: Decide what happens when customers call, record greetings, take calls in your browser, handle voicemail and let an AI voice agent answer.
---

With the phone channel, customers call your support number and your agents answer in the browser, right next to the inbox. Every call becomes a phone conversation, with voicemail recordings when nobody picks up. {% .lead %}

{% callout title="Telnyx runs outside the EU" type="warning" %}
Calls to the numbers you get in WeldCall don't use Telnyx: you take them in the browser without switching anything on. The rest of the phone channel uses Telnyx, a phone company outside the EU. On WeldSuite EU, a workspace owner or admin first switches Telnyx on under **Settings** → **Services outside the EU**. Until then, the parts that run on Telnyx are off: calls to numbers on Telnyx, syncing numbers, voice agents and connecting your own phone system.
{% /callout %}

---

## Get a phone number

Phone numbers belong to the workspace and are managed in **Settings** → **Phone Numbers**. See [Phone numbers](/weldcall/phone-numbers).

1. Get a number there.
2. Go to **Settings** → **Apps** → **WeldDesk** → **Phone**. Your numbers are listed, each with what happens when someone calls.

A number you get in WeldCall shows up here by itself once the carrier has set it up. For numbers on Telnyx, click **Sync numbers** to bring the list up to date.

If the page says numbers can't be bought or ported on this edition yet, you can still connect the numbers of your own phone system. See below.

---

## Choose what happens when someone calls

1. On the **Phone** page, click **Edit route** next to a number.
2. Under **When someone calls**, choose one:

   | Choice | What the caller gets |
   | --- | --- |
   | **Ring agents** | The caller waits in a queue while your agents are rung in their browser. |
   | **Keypad menu** | The caller presses a key to choose: a team, an AI voice agent, a number or voicemail. |
   | **Voicemail** | The caller hears a greeting and leaves a message. |
   | **AI voice agent** | An AI voice agent answers the call. |
   | **Forward to a number** | The call is transferred to another number, in international format such as +31201234567. |
   | **Hang up** | The call is not answered. |

3. Fill in the details and click **Save route**.

A number without a route hangs up, unless it's a WeldCall number assigned to a member: that one rings the member, then takes a voicemail. See [Assign a number to a member](/weldcall/phone-numbers#assign-a-number-to-a-member). You need permission to manage settings to change a route.

On a WeldCall number, **AI voice agent** isn't offered yet, as a route or as a menu choice. **Forward to a number** only takes a number WeldCall can call; another number is refused with "This destination is not available".

### Ring agents

| Setting | What it does |
| --- | --- |
| **Who rings** | A team, to ring only its available members, or **Every available agent**. |
| **Greeting** | Played before the agents ring. Leave it empty for none. On a WeldCall number it's a recording; on other numbers it's text, read out by a synthetic voice. |
| **Language of the spoken texts** | The language the greeting and prompts are read out in, by a synthetic voice. Not on WeldCall numbers, which play recordings. |
| **Ring time** | How long one round of ringing lasts, in seconds. |
| **Maximum wait** | How long the caller waits for an agent, in seconds. |
| **When nobody answers** | **Take a voicemail** or **Hang up**. |
| **Voicemail greeting** | Played before the beep. On a WeldCall number it's a recording, and without one the caller goes straight to the beep. On other numbers it's text; leave it empty for the standard greeting. |

The caller hears a ringing tone while all available agents' browsers ring at once, and the first to accept gets the call. If nobody has **Take calls** on, the **When nobody answers** choice runs at once; otherwise it runs after the **Maximum wait**.

### Keypad menu

1. Write the **Prompt**, for example "Press 1 for sales, 2 for support." On a WeldCall number, record it instead: a menu there can't be saved without a recorded prompt.
2. Click **Add choice** for each option, up to 9. Give each a **Key**, a **Label** and an **Action**: **Ring agents**, **Voicemail**, **AI voice agent** or **Forward to a number**.
3. Under **When the caller presses nothing**, choose what happens when the caller presses nothing or a wrong key after the prompt has played twice.

The ringing and voicemail settings apply to the choices that ring agents or take a voicemail.

### Record greetings for a WeldCall number

A WeldCall number plays recordings, not text read out by a synthetic voice. Its **Greeting**, **Voicemail greeting** and menu **Prompt** each have a recorder.

{% figure src="/images/help/welddesk-phone-route.png" alt="The route of the Support line number in WeldDesk phone settings: Ring agents for the Customer support team, a recorded Greeting and Voicemail greeting each with Record, Upload file, Play and Remove, ring time 20 seconds, maximum wait 180 seconds and Take a voicemail when nobody answers" caption="On a WeldCall number, the greeting and the voicemail greeting are recordings." /%}

To record one:

1. Click **Record**, allow your browser to use the microphone, say the text and click **Stop recording**. Or click **Upload file** to use an audio file you already have.
2. Click **Play** to listen to it. To start again, click **Remove**, or record over it.
3. Click **Save route**.

A greeting or voicemail greeting can last up to 60 seconds, a menu prompt up to 90. A recording stops by itself at that length, and a longer file is refused. Your browser converts the audio to telephone quality before it's uploaded.

If the editor says "Inbound calls on carrier numbers are not set up on this server", the recorders are locked and calls to WeldCall numbers can't be taken on this installation yet. Ask your administrator.

---

## Take calls in your browser

1. Open the WeldDesk inbox.
2. Click your status above the conversation list (**Available**, **Away** or **Take calls**) and switch on **Take calls**. The status button then shows a phone: green when your browser is ready to ring.
3. Allow your browser to use the microphone when it asks.

When a call comes in, a card shows who is calling and how long they have waited, with **Accept** and **Decline**. Click **Accept** to answer. During the call, click **Open conversation** on the card to see the phone conversation in the inbox. Its header shows **Live call**.

Calls to WeldCall numbers ring the same way, with nothing else to set up. **Decline** stops the ringing for you only: the call keeps ringing for your colleagues. When a colleague answers first, your card says **Answered by a colleague**.

Calls that are waiting for an agent are the first rows of the inbox list, under **Waiting calls**, in **All open**, **Assigned to me**, **Unassigned** and **Phone**. Each row shows the caller, the team, how long they have waited, and **Ringing** while the call rings an agent. Click **Pick up** to take one. You need **Take calls** on to pick up.

When your browser isn't ready, the menu says why next to **Take calls**: **Connecting**, **Microphone blocked** or **Not connected**, with **Try again**. If the microphone is blocked, allow it in your browser's site settings and switch **Take calls** on again.

---

## Voicemail

When a caller leaves a voicemail, it lands on the phone conversation in the inbox, with the recording to play. Answer it like any other conversation.

On a WeldCall number, a voicemail is always recorded and can last up to three minutes. Click **Play voicemail** on the conversation to listen to it. In WeldCall, the call's page shows a **Voicemail** badge.

---

## What calls cost

On a WeldCall number, a call costs a flat 3 credits a minute of talk time once a member answers, from your workspace's balance. Every started minute counts. Ringing, waiting and voicemail cost nothing. A forwarded call is charged at the rate of the country you forward to, for as long as it's connected.

On numbers on Telnyx, waiting minutes are metered like talk minutes.

---

## Call a customer

Click the phone icon (**Call** and the customer's number) in the header of a conversation to call the customer from your browser. It shows when the customer has a phone number and the workspace has a number to call from. The call is logged in the conversation.

---

## Let an AI voice agent answer

A voice agent is an AI assistant that answers calls, helps the caller and transfers them to a person when needed. Voice agents run on Telnyx, and can't answer calls to WeldCall numbers yet.

1. Go to **Settings** → **Apps** → **WeldDesk** → **Voice agents**, or click **Voice agents** on the **Phone** page.
2. Click **New agent**.
3. Enter a **Name**, the **Greeting** it says first and a **System prompt** that tells it how to behave.
4. Enter **Transfer to (E.164)**: the number it transfers callers to when they need a person.
5. Make sure the agent is **Enabled** and save it.
6. On the **Phone** page, edit a number's route and choose **AI voice agent**, or add it as a choice in a keypad menu.

---

## Use your own phone system

Keep Xelion, Dstny or another phone system (SIP trunk or PBX) instead of moving your numbers. Calls to its numbers arrive in WeldDesk and follow the route you set.

1. On the **Phone** page, under **Your own phone system**, click **Connect a phone system**.
2. **Your phone system**: enter a **Name**, pick the **Phone system** and choose **How does it sign in?**: **By IP address** (list its public IP addresses) or **With a username and password**.
3. **Enter these in your phone system**: add a SIP trunk in your phone system with the details shown, then send the calls of your numbers to it. A password is shown only once, so copy it now.
4. **Add the numbers** your phone system sends to WeldDesk.

To show one of these numbers when you call out, use **Verify for outbound caller ID** next to it.

---

## Next steps

- [Reports](/welddesk/analytics): calls offered, answered, missed and waiting times
- [Handle conversations](/welddesk/handle-tickets)
- [WeldCall](/weldcall)
