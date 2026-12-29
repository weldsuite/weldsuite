---
title: Users and profiles
description: Find the people who visit your site, read their profile and activity, link them to WeldCRM people, see their website activity in WeldCRM, and erase a person on request.
screenshots_todo:
  - file: weldpanel-users.png
    shows: The Users list with the search box, the cohort filter and identified and anonymous visitors
  - file: weldpanel-profile.png
    shows: A user profile in its panel on the Overview tab with first and last seen, anonymous ids, the WeldCRM section with its person and Not this one, properties and the WeldCRM button
  - file: weldpanel-crm-website-activity.png
    shows: A WeldCRM person with the Website activity card showing last seen, recent activity and recordings
---

**Users** lists the people your site has identified. Open someone to see their properties, what they did and their recordings. {% .lead %}

Seeing users needs the **View tracked user profiles** permission, because a profile can hold an email address.

---

## Find a person

Open **Users** under **Behaviour**.

- **Search** by name, email or id.
- Click **Filter** and pick a **Cohort** to see only the people in it.

The list shows each person with their email, when they were first and last seen, and their properties.

A person appears here once your site calls `identify()` for them, or your server sets profile properties for them. Call `people.set()` to give them a name and email. See [Track events and identify users](/weldpanel/track-events). Anonymous visitors are counted in your reports and can be watched in **Recordings**, but have no profile.

---

## A person's profile

Click a person to open their profile in a panel. It has three tabs:

- **Overview**: the email, **First seen**, **Last seen**, **Events (90 days)**, the **User id**, the **Anonymous ids** linked to it (one per browser or device), the **WeldCRM** person and all **Properties**.
- **Activity**: their events of the last 90 days, newest first.
- **Recordings**: their recorded visits. Click one to watch it.

---

## Link a user to a WeldCRM person

WeldPanel finds the WeldCRM person a user belongs with by email: the oldest WeldCRM person with the profile's email, or else with it as an alternate email. The **WeldCRM** section on the **Overview** tab shows who it is and how they were found (**Same email address** or **Linked by hand**). **Open in WeldCRM** at the top of the panel takes you to them.

If you can edit WeldCRM people, you can correct it there:

- **Link** or **Change**: search WeldCRM and pick the person yourself.
- **Not this one**: turn down a match that is wrong. The section then says who was turned down, and **Undo** brings the match back.
- **Unlink**: remove a person you linked. The email match applies again.

Nothing is written to WeldCRM. You only see WeldCRM people you are allowed to see there. Erasing the user removes their link too.

Groups work the same way: a group's **Overview** tab shows the WeldCRM company it belongs with, found through the group type's WeldCRM match property (**Matched by domain or name**) or linked by hand.

---

## Website activity in WeldCRM

When a WeldCRM person has WeldPanel users, the person's page shows a **Website activity** card. Their users are the ones linked to them, and the ones whose email is the person's email or one of their alternate emails, unless that match was turned down or the user is linked to someone else. The card shows:

- when they were last on your site;
- their **Recent activity**, such as the pages they viewed;
- their **Recordings**, with a link to watch each visit;
- **Open in WeldPanel**, to their full profile.

If they visited more than one of your projects, the card shows each project.

The card only reads from WeldPanel. Nothing is written to WeldCRM, and no CRM person is created for a visitor. It shows when WeldPanel is installed and you can see user profiles. A person who never visited gets no card.

### The Product usage tab

The person also has a **Product usage** tab, for the last 26 weeks (or less, when your plan keeps events for a shorter time). For each of their users it shows:

- a square for every day: the darker the square, the more they did that day. Point at a square to see the day and the number of events. Days follow your own time zone;
- **First seen**, **Last seen**, and the number of **Visits** and **Events**;
- their **Top pages** and **Top events**;
- their **Latest visits**, with **Watch recording** when the visit was recorded and you can see recordings.

Their visits also appear in the person's **Activity** tab, one line per visit, between the emails, calls and notes. Nothing is stored in WeldCRM: when you erase a user in WeldPanel, their visits disappear there too.

A WeldCRM company has a **Product usage** tab too: the WeldPanel groups that belong with it, each with its events and people over the last 30 days, its recent activity and its most active people.

---

## Erase a person

To act on a request to delete someone's data, for example under the GDPR:

1. Open the person's profile in the project.
2. Open the **⋮** menu at the top of the panel and click **Erase this person**.
3. Type the name shown to confirm, then click **Erase person**.

What happens:

- The profile and the links to their anonymous ids are removed at once. From then on, reports, the Users list and recordings leave the person out.
- Their recordings are deleted from storage at once, favourites included.
- The rest of their events are rewritten out of the analytics tables within a month.

This cannot be undone.

Erasing works per project. If the person used more than one of your projects, erase them in each. Search the **Users** list by their email to find them.

Erasing needs the **Erase tracked users** permission, which owners and admins have by default.
