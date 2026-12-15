---
title: Chat widget
description: Set up the WeldDesk chat widget, choose its office hours, recognise signed-in users and install it on your website.
---

The chat widget puts a chat button on your website. Visitors ask their question there, and it lands in your WeldDesk inbox as a chat conversation. {% .lead %}

---

## Create a widget

1. Go to **Settings** → **Apps** → **WeldDesk** → **Chat widget**.
2. Click **New Widget**.
3. Enter a **Widget Name**, for example the name of your website, and click **Create Widget**.

The widget's settings open. Make your changes and click **Save** at the top or the bottom of the page. You can have several widgets, for example one per website; click **Add Widget** to make another.

---

## Settings and appearance

| Setting | What it does |
| --- | --- |
| **Widget is enabled** | When this is off, the widget does not appear on your website. |
| **Greeting** | The welcome text on the widget's home screen. |
| **Brand color** | Your brand colour, used for the chat button and inside the widget. |
| **Position** | Show the chat button bottom **Right** or **Left**. |

---

## Office hours

Tell visitors when your team is around.

1. Switch on **Use office hours**.
2. Pick the **Timezone**.
3. For each day, set **From** and **Until**, or mark the day **Closed**.
4. Write an **Away message**.
5. Choose an **Expected reply time**: **In a few minutes**, **Within an hour**, **In a few hours**, **Within a day** or **Not shown**. It shows in the widget header.

Outside office hours, the widget shows your away message and when you are back, and asks visitors for their email so you can answer by email.

---

## Recognise signed-in users

If visitors sign in on your website or app, identity verification lets the widget know who they are. Their conversations are then tied to their account on your site, and they don't have to leave their email.

You need a developer for this step, and permission to manage workspace settings.

1. Under **Identity verification**, click **Manage**, then **Set up identity verification**.
2. Copy the **Identity secret** and store it on your server. Never put it in your website's code or in a link.
3. On your server, sign a token for the signed-in user with the secret. It holds the user's ID, and optionally their email and name, and expires within 30 days.
4. In the browser, pass the token to the widget when it loads. Pass it again after a sign-in without a page reload, and clear it on sign-out.

The panel shows example code for each step to copy.

Switch on **Only allow signed-in users** to let only visitors with a valid token chat. Anonymous visitors then see a message to sign in first.

Use **Rotate secret** if the secret may have leaked. Tokens signed with the old secret stop working at once, so update your server right away. **Turn off** deletes the secret, and visitors chat anonymously again.

---

## Install the widget on your website

1. Scroll to **Install Code** on the widget's settings page.
2. Open the section for your website:
   - **Vanilla JavaScript / HTML**: a short script to add to your HTML pages.
   - **React / Next.js**, **Vue 3**, **Angular** or **Svelte**: install the package `@weldsuite/helpdesk-widget-sdk` and add the component.
3. Copy the code with the copy button and add it to your website.

The code already holds your **Widget ID** and the address of the WeldSuite widget server, so copy it from the page instead of typing it. The chat button appears on your website once **Widget is enabled** is on.

{% callout title="Deleting a widget" %}
Deleting a widget stops the chat on every website that uses it. To pause the chat for a while, switch off **Widget is enabled** instead.
{% /callout %}

---

## What visitors see

The widget has two tabs:

- **Home**: your greeting, your announcements and a **Send us a message** button.
- **Messages**: the visitor's conversations with your team.

When a visitor starts typing a question, the widget suggests matching help articles under **These articles might help**. See [Knowledge base](/welddesk/knowledge-base).

Visitors can attach files and see when someone on your team is typing. They can leave their email under **Get notified by email**, so you can still reach them after they leave your site.

---

## Customer satisfaction

When you close a chat conversation, the widget asks the visitor **How did we do?** They give one to five stars, from **Terrible** to **Amazing**, and can add a comment.

The rating shows in the conversation details in the inbox. In [Reports](/welddesk/analytics), **Customer satisfaction** shows the share of 4 and 5 star ratings.

---

## Next steps

- [Handle conversations](/welddesk/handle-tickets)
- [Knowledge base](/welddesk/knowledge-base)
- [Email channel](/welddesk/email-channel)
