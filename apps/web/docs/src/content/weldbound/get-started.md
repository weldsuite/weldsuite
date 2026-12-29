---
title: Set up WeldBound
description: Install WeldBound, set the sender and postal address, choose topics, set up a sender domain for marketing, and understand your sending level and limits.
screenshots_todo:
  - file: weldbound-settings-general.png
    shows: Settings → Apps → WeldBound, General tab, with Sender, Postal address, Consent and Tracking
  - file: weldbound-settings-domains.png
    shows: The Sender domains tab with a domain that is verified, has DKIM and DMARC OK and is Enabled for marketing
  - file: weldbound-settings-sending.png
    shows: The Sending status tab with the sending level New, the daily limit and Sent today
---

Before your first campaign, tell WeldBound who sends, where your business is, and which domain the email comes from. It all happens in **Settings → Apps → WeldBound**. {% .lead %}

While you have no subscribers and no campaigns yet, the **Overview** shows a **Set up WeldBound** card with the first steps.

---

## Install WeldBound

An owner or admin installs WeldBound from the **App Store**. There is no approval step: a new workspace can send straight away, with a low daily limit that grows with good results (see [Sending limits](#sending-limits)).

Only owners and admins can change the settings below. Other roles see them read-only.

---

## Sender and postal address

Open **Settings → Apps → WeldBound**. On the **General** tab:

| Section | What to fill in |
| --- | --- |
| **Sender** | **From name** and **From email**: who your emails come from. Use an address on a sender domain that is enabled for marketing (see below). **Reply-to email** is optional; replies then go there instead. |
| **Postal address** | Required. Every marketing email shows it in the footer, and WeldBound does not send a campaign without it. |
| **Footer text** | Optional text in the footer of every email, above the unsubscribe link, for example why people receive it. |
| **Brand** | **Logo URL** and **Brand colour** for the confirmation, unsubscribe and preference pages your subscribers see. |
| **Language of system pages** | The language of confirmation emails and of the unsubscribe and preference pages. **Automatic** follows the reader's language. |
| **Consent** | **Double opt-in by default**: new contacts confirm by email before they receive anything. It is on unless you switch it off. |
| **Tracking** | **Track opens** and **Track clicks**: the defaults for new campaigns. You can change them per campaign. |

Click **Save changes**.

Confirmation emails are sent from this sender too. Until the sender is set, people who sign up stay **Waiting for confirmation**.

---

## Topics

People subscribe to topics, and a campaign goes to the people subscribed to one topic. A **Newsletter** topic exists from the start; it is the **Default** topic.

On the **Topics** tab:

- **Add topic** with a **Name** and a **Description**. The description is shown on the preference page.
- **Visible on the preference page** decides whether subscribers see the topic there. **Hidden** topics are for you only.
- Use the arrows to set the order of the topics on the preference page.
- **Archive** a topic you no longer use. Nobody can subscribe to it any more and it disappears from the preference page. Existing subscriptions are kept. The default topic cannot be archived.

Keep topics few and clear. People unsubscribe from one topic rather than from everything when they can choose.

---

## Sender domain

Marketing email is sent from a domain you own, signed with its own DKIM key. Domains are added and verified in WeldMail, and enabled for marketing in WeldBound:

1. Go to **Settings → Apps → WeldMail → Domains** (the **Open WeldMail domains** button on the WeldBound tab takes you there) and add the domain, for example `example.com`.
2. Add the DNS records it shows at your DNS provider. Is the domain in WeldHost? Then add them there, see [Add DNS records](/weldhost/manage-dns-records).
3. Verify the domain in WeldMail. DNS changes can take a while to show; if the records are not visible yet, try again in a few minutes.
4. Back on the **Sender domains** tab of WeldBound, click **Enable for marketing**. This registers the domain with WeldBound's marketing mail servers.

For each domain the **Sender domains** tab shows **Domain verified**, **DKIM**, **DMARC** and **Enabled for marketing**. Add a DMARC record as well: without one, many mailbox providers send your email to spam, and a campaign does not pass its checks.

The **From email** of your campaigns must be an address on a domain that is enabled for marketing.

---

## Sending limits

Mailbox providers judge every sender by how recipients react. To keep WeldBound email out of spam folders, every workspace has a **sending level** with a daily limit, and the level grows with good results.

The **Sending status** tab shows your **Sending level**, the **Daily limit**, **Sent today**, the **Monthly allowance** of your plan and **Sent this month**, and whether sending is on.

| Level | Recipients per day | How you get it |
| --- | --- | --- |
| **New** | 500 | Every workspace starts here. |
| **Standard** | 20,000 | Automatically, after 3 campaigns of at least 100 recipients each, with fewer than 2% hard bounces and fewer than 0.1% complaints. |
| **Trusted** | No daily limit | Set by WeldSuite. |
| **Restricted** | 100 | Automatically, when your last 30 days had more than 3% hard bounces or more than 0.1% complaints. WeldSuite then reviews your workspace. |
| **Suspended** | None | Set by WeldSuite. Contact support. |

A hard bounce means the address does not exist. A complaint means the recipient marked your email as spam.

Every recipient of a campaign counts once. Test emails and confirmation emails do not count. When a campaign has more recipients than today's limit leaves, the rest goes out on the following days.

### Monthly allowance

Your plan includes a number of campaign emails each month, for the whole workspace. You see what you used on the **Sending status** tab, and as **Campaign emails** under [Monthly allowances](/settings/billing-and-credits#monthly-allowances). The count starts again on the first of the month.

On a plan that stops at its allowance, a campaign that is still going out pauses when the allowance is used up. **Resume** it when the next month starts, or upgrade your plan. A campaign with more recipients than you have emails left cannot be scheduled.

### Automatic pauses

WeldBound watches every campaign while it goes out. Once 500 emails are delivered, a campaign pauses itself when more than 5% of them hard-bounce or more than 0.3% of recipients complain. The campaign shows why it paused.

Find out what went wrong before you continue: where did these addresses come from, and did these people expect your email? You can **Resume** a paused campaign once. If it pauses again, only WeldSuite support can resume it.

{% callout title="Self-hosted installs" %}
Sending needs two things your administrator sets up: the marketing mail connection (`MAIL_MARKETING_SMTP_URL`) and a link domain (`BOUND_LINK_DOMAIN`) for unsubscribe, tracking and confirmation links. Until then the **Sending status** tab shows **Sending servers are not set up** or **No link domain**, and campaigns cannot be sent.
{% /callout %}

---

## Next steps

- [Contacts and consent](/weldbound/contacts-and-consent)
- [Import contacts](/weldbound/import-contacts)
- [Signup forms and preferences](/weldbound/signup-forms)
