---
title: Reports
description: See how your support team is doing, watch the live queue, build your own reports, email them on a schedule and read the data in Power BI or Excel.
---

WeldDesk's reports show how many conversations come in, how fast your team answers and solves them, whether SLA targets are met and how happy customers are. {% .lead %}

Open **WeldDesk** and look under **Reports** in the sidebar: **Overview**, **Wallboard**, **Phone**, **Custom reports** and **Scheduled reports**. You see the reports your role allows.

---

## Overview

The **Overview** shows your team's results over a **Period**: the last 7, 30 or 90 days, this month, this quarter or this year. Each number is compared with the period before.

| Number | What it counts |
| --- | --- |
| **New conversations** | Conversations that came in. |
| **Resolved** | Conversations that were closed. |
| **First response (median)** | The typical time until the first reply. |
| **Resolution time (median)** | The typical time until a conversation is closed. |
| **SLA achieved** | The share of SLA targets that were met. |
| **Customer satisfaction** | The share of 4 and 5 star ratings from the chat widget. |

Below the numbers:

- **Right now**: how many conversations are **Open**, **Unassigned** and **Waiting on your team**.
- Charts of **Conversations** (new and resolved), **Response and resolution times**, and conversations **By channel** and **By priority**.
- Tables per agent and per team, with their new and resolved conversations, response and resolution times and CSAT.

Days are counted in your workspace's time zone, which you set in [Business Settings](/settings/workspace-details). Response and resolution times are calendar time; SLA achievement counts the operational hours of each SLA policy.

---

## Wallboard

The **Wallboard** shows the queue as it is right now and refreshes by itself. Put it on a screen in the office.

- Choose a **Team**, or all teams.
- Click **Full screen** to fill the screen.

It shows the **Open**, **Unassigned** and **Waiting on us** conversations, the **Longest wait**, how many conversations have their **SLA breached** or **SLA at risk**, **New today**, **Resolved today** and the **First response (median)**. Below that are the conversations **Due next**, a line per team and per agent, and the phone queue when you use the phone channel.

---

## Phone

The **Phone** report shows how your team handles calls over a period:

- **Calls offered**, **Answered**, **Missed**, **Abandoned** and **Voicemail**, with the answer rate.
- Wait times, time to abandon and handle times, as averages and medians, and the **Longest wait**.
- Calls per day, week or month, and **Calls by hour of day** (in your workspace's time zone).
- Tables **Per agent** and **Per team**.

Calls only show up once a phone number rings your agents. See [Phone channel](/welddesk/phone-channel).

---

## Custom reports

Build your own dashboards from charts.

1. Click **Custom reports** in the sidebar.
2. Click **New Report**, enter a **Title** and optional **Description**, and click **Create Report**.
3. Click **Add Chart**.
4. Choose a chart type, then what it shows: the **Entity** (**Tickets**, **Customers**, **Agents**, **Response Time** or **Satisfaction**), the **Metric**, the **Period** and how to **Group By**.
5. Give the chart a title, set its colours and other appearance options, and click **Add Chart**.

To arrange the charts, click **Edit**, drag and resize them, and click **Save Layout**. To put them in even rows, click **1**, **2**, **3** or **4** for the number of charts per row; **Custom** brings your own layout back.

---

## Export and schedule

On the **Overview** and on a custom report:

- Click **Export CSV** to download the data as a spreadsheet file.
- Click **Schedule** to email it on a schedule.

To manage your schedules, click **Scheduled reports** in the sidebar, then **New schedule**:

1. Enter a **Name** and pick the **Report**: the **Overview** or one of your custom reports.
2. For the overview, choose the **Period** it covers.
3. Choose the **Frequency** (**Every day**, **Every week** or **Every month**), the day, the **Time** and the **Time zone**.
4. Add the **Recipients**' email addresses. Press **Enter** or a comma after each one.
5. Optional: tick **Attach the data as CSV**, and pick the **Email language**.
6. Leave **Send on schedule** on and click **Save**.

The list shows each schedule's next and last run. Use the menu on a schedule to **Edit** it, **Send now** or **Delete** it.

---

## BI connector

The BI connector lets you read your helpdesk data in Power BI or Excel. It is a read-only OData feed. When your workspace offers it, you find it under **Settings** → **Apps** → **WeldDesk** → **BI connector**.

1. Create an API key under **Settings** → **API keys**, with the **Reports (BI connector)** permission. That key can read helpdesk data and nothing else.
2. Copy the **OData feed URL** from the **BI connector** page.
3. In Power BI Desktop, choose **Get data** → **OData feed**. In Excel, open the **Data** tab and choose **Get Data** → **From Other Sources** → **From OData Feed**.
4. Paste the feed URL and choose **OK**.
5. Choose **Basic**. Enter any username, and the API key as the password.
6. Pick the tables you need and choose **Load**.

The feed has tables for conversations, messages, SLA clocks, calls, teams, ticket types, agents, problems, catalogue items and articles. Message text, attachments and call recordings are never included.

{% callout title="Scheduled refresh in Power BI" %}
After you publish to the Power BI service, open the dataset settings, edit the data source credentials and choose **Basic** with the same username and API key. Without this, a scheduled refresh fails.
{% /callout %}

---

## Next steps

- [SLA policies](/welddesk/sla-policies)
- [Chat widget](/welddesk/chat-widget): collect customer ratings
- [Phone channel](/welddesk/phone-channel)
