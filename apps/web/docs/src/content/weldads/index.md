---
title: WeldAds
description: Keep a record of your ad campaigns, their objectives and budgets in WeldSuite. WeldAds does not connect to any ad platform.
---

WeldAds keeps your ad campaigns in WeldSuite: their ad account, objective, budget and status. {% .lead %}

{% callout title="No ad platform connection" type="warning" %}
WeldAds does not connect to Meta, Google, LinkedIn or any other ad platform. The ad accounts you add are not connected to it, campaigns you create or change are not sent to an ad platform, and spend, impressions and clicks are not fetched from one. Campaigns exist only in WeldSuite.
{% /callout %}

---

## Where things are

| Sidebar item | What it holds |
| --- | --- |
| **Overview** | The number of ad accounts, selected ad accounts and campaigns |
| **Campaigns** | Your campaigns, with their budget, status and figures |
| **Ad accounts** | The ad accounts campaigns are created on |
| **Analytics** | How many campaigns are active and what they may spend, see [Analytics](/weldads/analytics) |

---

## Ad accounts

A campaign belongs to an ad account. To add one:

1. Open **Ad accounts** and click **Add ad account**.
2. Choose the **Platform**: Meta (Facebook, Instagram) or Google Ads.
3. Enter the **Account name** and choose the **Currency** its budgets are in.
4. Click **Add ad account**.

{% figure src="/images/help/weldads-accounts.png" alt="The WeldAds Ad accounts page with two ad accounts, one on Meta and one on Google Ads, each with its currency, a remove button and a switch" caption="Ad accounts lists the accounts your campaigns are planned on." /%}

The account exists only in WeldSuite: nothing is connected to the platform. The switch next to an account decides whether campaigns can be created on it; it is on for an account you just added.

**Remove ad account** (the bin next to an account) deletes the account and every campaign on it. **Disconnect** only shows when your workspace still has a platform connection from earlier, and removes that connection with its accounts and campaigns.

---

## Create a campaign

You need at least one ad account that is switched on. In a workspace without ad accounts, **Campaigns** offers **Add ad account** first.

1. Open **Campaigns** and click **Create campaign**.
2. Choose the **Ad account**.
3. Enter the **Campaign** name.
4. Choose the **Objective**: Traffic, Sales, Leads, Awareness, Engagement or App promotion.
5. Enter a **Daily budget** or a **Lifetime budget**, in the account's currency, such as 10.00.
6. Tick **Create as paused** to start the campaign paused.
7. Click **Create campaign**.

---

## Manage campaigns

The **Campaigns** table shows each campaign's **Campaign** name, **Ad account**, **Status** (Active, Paused, Deleted or Archived), **Spend**, **Impressions**, **Clicks** and **CTR**. The figures stay empty unless the campaign already had them.

{% figure src="/images/help/weldads-campaigns.png" alt="The WeldAds Campaigns table with seven campaigns on two ad accounts, their status, empty spend, impressions, clicks and CTR, and an actions menu per row" caption="Campaigns lists each campaign with its ad account and status; the figures stay empty because nothing is fetched from an ad platform." /%}

Open the **Actions** menu on a row to:

- **Edit campaign**: change the name, objective or budget.
- **Pause** an active campaign, or **Activate** a paused one.

---

## Next steps

- [Install apps](/getting-started/install-apps)
- [Team and permissions](/settings/team-and-permissions)
- [WeldSocial](/social)
