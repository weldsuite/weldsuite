---
title: Events
description: Read every event your site and servers send, with its properties. Filter by event, person, property or date, and follow new events as they come in.
---

**Events** lists every event WeldPanel received, newest first. Use it to check that an event arrives with the right properties, or to see step by step what someone did. {% .lead %}

Seeing events needs two permissions, **View analytics reports and dashboards** and **View tracked user profiles**, because each event names the person behind it.

---

## Find events

Open **Events** under **Behaviour**.

- **Date range** picks the period. Scroll down to load older events.
- **All events** picks the events to list. Choose more than one to see them together. The cross after an event's name takes it out again.
- **Filter** narrows the list on a **Visit or page** field (page path, country, device and so on), an **Event property**, a **User property** or a **Cohort**.
- **Search** takes the id of one person: your user id after `identify()`, or the id of an anonymous visitor. The whole id is needed.

The list shows each event with the person, the page, the country and the time. The download button saves the events loaded so far as a CSV file.

{% figure src="/images/help/weldpanel-events.png" alt="The Events page with the newest events of a website, and the event Quote requested opened at the side with its properties and details" caption="Click an event to see everything it was sent with." /%}

---

## Look at one event

Click an event to open it. **Properties** lists everything it was sent with: your own properties first, then the ones WeldPanel adds, which start with `$`. **Details** shows the person, page, referrer, campaign, location, device and the event id.

- **Open profile** goes to the person. Anonymous visitors have no profile.
- **Open visit** goes to the visit the event belongs to, with its recording if there is one. You need permission to watch recordings.
- **Only this event** and **Only this person** narrow the list.
- **Mark as bot** takes the visitor out of your reports, see [Bots](/weldpanel/bots). Only for people who can manage the project.

---

## Follow new events

Turn on **Live** to keep the newest 100 events of today and yesterday on screen. The list asks for new events every 30 seconds, and your event picks, filters and search still apply.

An event can take up to about five minutes to show up. To see who is on your site this moment, use the [Live view](/weldpanel/overview-and-live#live-view).
