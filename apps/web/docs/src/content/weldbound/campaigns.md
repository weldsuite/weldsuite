---
title: Send a campaign
description: Create a WeldBound campaign in four steps (audience, content, settings, review), fix what the checks find, send a test, send now or schedule, and pause, resume or cancel.
screenshots_todo:
  - file: weldbound-campaign-review.png
    shows: The Review step with Checks before sending, Send a test and Send
---

A campaign is one email to the people who are subscribed to one topic. You build it in four steps: **Audience**, **Content**, **Settings** and **Review**. {% .lead %}

Members can prepare a campaign. Only owners and admins can send, schedule, pause, resume, cancel or unschedule one.

---

## Create a campaign

Open **Campaigns** and click **New campaign**. Click **Save draft** whenever you like; the campaign stays a **Draft** until it is sent or scheduled.

### Audience

- **Campaign name**: only you and your team see it.
- **Topic**: only people who are subscribed to this topic receive the campaign.
- **Only people in these lists**: narrow the audience down to people in one or more WeldCRM lists. Leave it empty to send to everyone subscribed to the topic.
- **Leave out people in these lists**: skip the people in these WeldCRM lists.

**Estimated audience** shows how many people the campaign reaches. Lists only narrow the audience: a person on a list who is not subscribed to the topic never receives the campaign.

{% figure src="/images/help/weldbound-campaign-audience.png" alt="The Audience step of a draft campaign with its name, the Monthly newsletter topic, one list to include, one list to leave out and an estimated audience of 1,124" caption="The Audience step: a topic, lists that narrow it down or leave people out, and the estimated audience." /%}

### Content

- **Subject**, and the **Preview text** that many email apps show next to the subject. Both can hold merge tags.
- Choose where the email starts: a **Blank page**, one of the **Ready-made layouts**, or one of **Your templates**. Then build it in the block editor, see [Templates and the editor](/weldbound/templates-and-editor).

The campaign keeps its own copy of the content, so your changes do not change the template. **Change starting point** replaces the content with another start.

### Settings

- **Sender**: the **From name**, and the **From address**, made of the part before the @ and a **Domain**. Only domains that are verified and enabled for marketing can be chosen. The **Reply-to address** is optional. The defaults come from the app's settings.
- **Tracking**: **Track opens** and **Track clicks** for this campaign.
- **UTM parameters**: added to every link, so your web analytics can tell which visits came from this email. **Fill in suggested values** fills them in for you. Leave them empty to add nothing.

### Review

The last step checks the campaign, lets you send a test and sends it. The checks and the send use the saved campaign: when you have unsaved changes, click **Save now** first.

---

## Checks before sending

WeldBound checks every campaign before it can be sent or scheduled. A failed check says what is wrong. **Fix** takes you to the step to change, and **Fix in settings** opens **Settings → Apps → WeldBound**. Click **Check again** when you are done.

| Check | Fails when | How to fix it |
| --- | --- | --- |
| **Topic** | No topic is chosen, or the topic was archived. | Choose a topic in **Audience**. |
| **Audience** | Nobody would receive the campaign. | Choose another topic, or change the lists. |
| **Subject** | The subject is empty. | Write one in **Content**. |
| **Sender** | The from name or address is missing, or the address is not on a domain that is ready for marketing. | Fill them in under **Settings**. |
| **Sending domain** | The domain of the from address is not verified, or not enabled for marketing. | Verify the domain in WeldMail (**Settings → Apps → WeldMail → Domains**), then click **Enable for marketing** on the **Sender domains** tab. |
| **DMARC** | The domain has no DMARC record. | Add a DMARC record at your DNS provider, then check the domain again in WeldMail. |
| **Postal address** | Your postal address is not set. | Add it on the **General** tab of the settings. |
| **Content** | The email is empty, or a block has a problem. | Fix it in **Content**. |
| **Merge tags** | The subject or the email uses a merge tag or filter that does not exist. | Correct it, see [the list of merge tags](/weldbound/templates-and-editor#merge-tags). |
| **Email size** | The email is too large. Gmail cuts off long emails and hides the rest, footer included. | Shorten the email, or use fewer blocks and less raw HTML. |
| **Sending service** | This installation has no mail servers for marketing email. | Ask your administrator. |
| **Link domain** | This installation has no link domain for unsubscribe and tracking links. | Ask your administrator. |
| **Sending policy** | Sending is paused, restricted or suspended for your workspace. | See the **Sending status** tab, and contact support. |
| **Daily limit** | Your workspace has no room left today, or this month's allowance is used up. | Wait for the limit to reset, or send later. See [Sending limits](/weldbound/get-started#sending-limits). |

---

## Send a test

Under **Send a test**, choose up to 5 members of your workspace and click **Send test**. Tests only go to members of your workspace, and they do not count as sent. Open the test in more than one email app, and on a phone.

---

## Send now or later

Under **Send**, choose **Send now** or **Schedule for later** with a date and a time. Click **Send campaign** or **Schedule campaign**, check the number of recipients and confirm.

- The list of recipients is made when the campaign starts sending, and leaves out people who unsubscribed in the meantime.
- Each recipient is checked once more just before their email goes out. Someone who unsubscribed after the campaign started does not receive it.
- A person never receives the same campaign twice.
- Large campaigns go out over a while, at the pace mailbox providers accept, and within your [daily limit](/weldbound/get-started#sending-limits).

---

## Pause, resume, cancel

The campaign's page shows its status, with what you can do in that status.

| Status | What you can do |
| --- | --- |
| **Scheduled** | **Unschedule**, which makes it a draft again, or **Cancel campaign** |
| **Sending** | **Pause** or **Cancel campaign** |
| **Paused** | **Resume** or **Cancel campaign** |

- To change a scheduled campaign, **Unschedule** it, change it, and schedule it again.
- While a campaign is paused you can still change the audience and the settings, but not the subject or the content. **Resume** sends the rest.
- **Cancel campaign** stops it for good. People who already received it keep it; the rest will not get it. A cancelled campaign cannot be started again, but you can **Duplicate** it.
- A campaign can also pause itself when too many emails bounce or recipients complain. It then shows the reason, see [Automatic pauses](/weldbound/get-started#automatic-pauses).

A campaign that has finished is **Sent**. **Failed** means WeldBound could not send it; the campaign shows why.

---

## The campaigns list

**Campaigns** lists every campaign with its status, when it was sent or scheduled, and its recipients, deliveries, opens and clicks. Search by name, or filter by status. The menu of each campaign has **Open**, **View report**, **Duplicate** (a new draft with the same content) and delete. A campaign that is sending or paused cannot be deleted; deleting a campaign also deletes its report.

---

## Next steps

- [Campaign reports](/weldbound/campaign-reports)
- [Templates and the editor](/weldbound/templates-and-editor)
