---
title: Traffic overview and live view
description: Read your site's traffic on the WeldPanel Overview, filter it, and see who is on your site right now.
---

The **Overview** shows your site's traffic: who came, from where, and what they looked at. **Live** shows who is there right now. {% .lead %}

---

## The numbers

| Number | Meaning |
| --- | --- |
| **Visitors** | Different people in the period |
| **Visits** | Separate visits. A visit ends after 30 minutes without activity. |
| **Pageviews** | Pages viewed |
| **Bounce rate** | The share of visits that saw one page and did nothing else |
| **Visit duration** | How long a visit lasted, on average |

Each tile also shows the change **vs. previous period**. To hide it, set the comparison menu next to the date range from **Compared to previous period** to **No comparison**.

Below the tiles:

- **Visitors and pageviews**: a chart over the period.
- **Pages**: **Top pages**, **Entry pages** (where visits start) and **Exit pages** (where they end).
- **Sources**: **Referrers** and the **UTM source**, **UTM medium** and **UTM campaign** of your links. Visits without a referrer are under **Direct / none**.
- **Countries**.
- **Devices**: **Devices**, **Browsers** and **Operating systems**.

Visitors who have not consented are counted with an id that changes daily, so they count as new visitors each day. See [Consent and cookieless counting](/weldpanel/consent).

---

## Filter and change the period

- **Click a row** in any list to filter the whole page on it, for example on one country or one page. Click it again to remove the filter.
- Use **Filter** for anything else (once a filter is set, the button is a **+** after the filters). Filter on a **Visit or page** field (page path, referrer, UTM, country, device, browser and so on), an **Event property**, a **User property** or a **Cohort**.
- Pick the period in **Date range**: **Today**, **Last 7 days**, **Last 30 days**, **Last 90 days**, **Last 12 months** or a **Custom range**.

{% figure src="/images/help/weldpanel-overview-filters.png" alt="The Overview filtered on Country is NL for the last 30 days, compared with the previous period, with the numbers and lists for visitors from the Netherlands only" caption="Filtered on one country: every number and list on the page follows the filter." /%}

---

## How fresh the data is

New events show up within about five minutes of happening, and results are kept for two minutes. Reload the page for the latest numbers.

A period longer than your plan keeps events shows only the events your plan still has. See [Usage and billing](/weldpanel/usage-and-billing#how-long-data-is-kept).

---

## Live view

The Overview shows how many people are online now. Click it, or open **Live** under **Behaviour**, to see the last 30 minutes on your site:

- **The map**: a dot on each country your visitors are in, bigger for more visitors. Point at a country to see how many. Drag to move the map; zoom with the **+** and **−** buttons at the bottom right, by pinching, with ⌘ or Ctrl and scroll, or by double-clicking. The square button under them shows the whole world again.
- **Active visitors**: everyone active in the last 30 minutes, and **Right now**: those active in the last 5 minutes. The Overview's "online now" number is the **Right now** one.
- **Time on site**: how long the visits of the last 30 minutes have lasted so far, on average, and **Pages per visit**: how many pages they saw, on average.
- **Active visitors by country**, **by page** and **by device**: the top one with its share, then the full list.
- **Sessions in the last 30 minutes**: each visitor, the page they are on (or left from), their country, how long the visit has lasted (**On site for**), when they last did something (**Last active**) and how many pages they saw (**Pages seen**). Use **Filter** to narrow it to a country, page or device, or search for a visitor or page.

The view updates by itself every few seconds.

{% figure src="/images/help/weldpanel-live.png" alt="The Live page with a world map of visitors in Europe, 18 active visitors in the last 30 minutes and 7 right now, time on site, pages per visit, and active visitors by country, page and device" caption="Live shows who has been on your site in the last 30 minutes, and where they are." /%}

With permission to see user profiles, each visitor is shown by their id: your user id after `identify()`, otherwise an anonymous id. Without that permission, every visitor shows as **Anonymous visitor**.
