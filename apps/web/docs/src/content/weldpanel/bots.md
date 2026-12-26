---
title: Bots
description: See the search engines, monitoring tools and other automated visits WeldPanel keeps out of your reports, why each one was taken for a bot, and mark visitors by hand.
---

Part of the traffic of every website comes from programs: search engines, monitoring tools, scripts that drive a browser. WeldPanel keeps those visits out of your reports, people, live view and recordings, and lists them under **Bots**. They do not count towards your plan. {% .lead %}

Seeing bots needs two permissions, **View analytics reports and dashboards** and **View tracked user profiles**. Marking a visitor by hand needs permission to manage the project's settings.

---

## Why a visit is taken for a bot

| Reason | What it means |
| --- | --- |
| **Known crawler** | The visitor said so itself: its browser name is that of a search engine, an AI crawler, a monitoring tool or a script. The list shows the name, such as Googlebot |
| **Browser driven by a program** | A headless browser, or a browser that reports that a program controls it. Your own automated tests end up here too |
| **Data centre, never clicked** | The visit came from the network of a hosting company and nobody clicked anything. One of the two is not enough: people do browse through a company network or VPN, and people do read without clicking |
| **More events than a person sends** | More than 600 events in one minute. The visitor stays a bot for the next 24 hours |
| **Marked by hand** | You or a colleague marked the visitor as a bot |

People who are signed in, so identified with `identify()`, are never taken for a bot because of a data centre. Events your own server sends with a [server key](/weldpanel/server-side) are not checked.

---

## Look through the bots

Open **Bots** under **Behaviour**. The list shows each visit with who came, why it was taken for a bot, the first page, the country and the number of events, the last one seen first.

- **Date range** picks the period. Bot visits are kept for 30 days.
- **All reasons** narrows the list to one reason. The number behind a reason is how many visits it caught in the period.

{% figure src="/images/help/weldpanel-bots.png" alt="The Bots page of a website with visits by Googlebot, bingbot, a headless browser and an unnamed visitor from a data centre, each with the reason, the first page, the country and the number of events" caption="Every visit left out of the reports, with the reason." /%}

---

## Mark a visitor by hand

**When a person was taken for a bot**, open the menu at the end of the row and choose **Not a bot**. Their new visits count from then on. The visits already in the list stay there. A visitor who did not give consent gets another id every day, so for them the mark lasts until the end of the day.

**When a bot got through**, choose **Mark as bot** in the menu of the person's profile, or on one of their events under [Events](/weldpanel/events). They disappear from the reports within about two minutes, their earlier visits included, and new visits go to **Bots**.

**To undo a mark**, click **Marked by hand** at the top of the **Bots** page and then **Take back**. A visitor you had marked as a bot comes back in the reports with the visits they made before the mark.

A project can have 200 marks. When it is full, take one back before you add another.

---

## Turn the filter off

On the project's **Privacy & collection** tab, turn off **Leave out bots**. New automated visits then show up in every report like any other visit, and count towards your plan. Visitors you marked by hand as a bot count again too, until you turn the filter back on.

Changing the setting does not move earlier visits: what was collected as a bot stays on the **Bots** page until its 30 days are over.
