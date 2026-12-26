---
title: Use your own domain
description: Add your domain to WeldMail, publish its DNS records, catch mail to unknown addresses and read DMARC reports.
---

Send and receive WeldMail on your own domain, such as `you@yourcompany.com`. You add the domain, publish a few DNS records at your DNS provider, and create mailboxes on it once WeldMail has found them. If WeldHost manages the domain's DNS, WeldMail adds the records for you. {% .lead %}

{% callout title="Not in plans for private use" %}
Plans for private use have addresses on your workspace's WeldMail domain only. You can still register or connect a domain in WeldHost, for example for a website.
{% /callout %}

{% callout title="WeldMail becomes the domain's mail provider" type="warning" %}
Receiving a domain's mail in WeldMail means pointing its MX record at WeldMail. From then on, all mail for that domain arrives in WeldMail, and mailboxes at your previous provider stop receiving. Create the WeldMail mailboxes you need before you switch.
{% /callout %}

---

## If your domain is in WeldHost

When the domain is active in WeldHost and WeldHost manages its DNS, there is nothing to copy:

- **A new mailbox sets the domain up.** [Create a mailbox](/weldmail/connect-account) on the domain, and WeldMail adds the missing mail records in WeldHost and checks them.
- **For a domain that is still waiting for DNS**, open **Settings → Apps → WeldMail**, choose the **Domains** tab and click **Add records in WeldHost**.

Both need permission to add DNS records in WeldHost. Without it, the page shows the records so that you can add them by hand, or ask someone who has the permission to click the button.

WeldMail only adds what is missing. It never changes or deletes a record that is already there. When one is in the way, the page says which one and what to do:

| Status | What it means | What to do |
| --- | --- | --- |
| **Added, waiting for DNS** | The record is in WeldHost but not found on the internet yet | Wait up to an hour, then click **Check DNS** |
| **Conflict** on **Receiving** | Another mail provider receives the domain's mail | Delete its MX record in WeldHost if you want the mail in WeldMail, then add the records again |
| **Conflict** on **SPF** | The domain already has an SPF record | Edit it in WeldHost so that it also contains the part WeldMail shows |
| **On hold** | WeldMail adds its SPF record only once it receives the domain's mail | Solve the conflict on **Receiving** first |
| **Not added** | The DNS server refused the record | Read the message on the page and try again |

An existing DMARC record stays as it is. A record that is locked, or that WeldReach manages, stays too: see [Locked records](/weldhost/manage-dns-records).

The rest of this page is for domains whose DNS is managed somewhere else.

---

## Add the domain

You need permission to create mail accounts, usually an admin.

1. Open **Settings → Apps → WeldMail** and choose the **Domains** tab.
2. Enter the domain under **Domain**, for example `yourcompany.com`.
3. Click **Add domain**.

The domain appears in the list as **Waiting for DNS**. WeldMail's own domains, such as `weldmail.eu`, cannot be added.

---

## Prove the domain is yours

At first WeldMail shows one record: the **Ownership** record, a TXT record.

1. Click **Show DNS records** on the domain.
2. Add the ownership record at your domain's DNS provider. Use **Copy** next to each value to avoid typing mistakes.
3. Back in WeldMail, click **Check DNS**.

When WeldMail finds it, the mail records appear. Leave the ownership record in place afterwards: the domain stays verified only while it is there.

---

## Publish the mail records

| Purpose | Type | What it does |
| --- | --- | --- |
| **Receiving** | MX | Delivers the domain's incoming mail to WeldMail |
| **SPF** | TXT | Says WeldMail may send mail for the domain |
| **DKIM** | TXT | Lets receivers check that mail from the domain really comes from WeldMail |
| **DMARC (recommended)** | TXT | Tells receivers what to do with mail that fails those checks, and where to send reports |

1. Add each record at your DNS provider with exactly the **Type**, **Name**, **Value** and, for MX, **Priority** shown.
2. Click **Check DNS**. Each record shows **Found** or **Not found yet**.

New records can take up to an hour to show up. When every required record is found, the domain is **Verified** and you can [create mailboxes on it](/weldmail/connect-account).

{% callout title="One SPF and one DMARC record" %}
A domain may have only one SPF record and only one DMARC record. If yours already has one, change the existing record instead of adding a second one. WeldMail warns you when it finds more than one DMARC record, or one it cannot use, and shows the record to replace it with.
{% /callout %}

A mailbox on your domain cannot send until its DKIM record is published and verified. Until then, sending from it shows an error that points you here.

---

## Catch mail to unknown addresses

Catch-all delivers mail sent to any address on the domain that has no mailbox, such as a typo or an old address, into one mailbox of your choice. It is off by default.

1. On the verified domain, choose the **Catch-all mailbox**.
2. Switch on **Catch-all**.

---

## Read DMARC reports

Mail providers that receive mail from your domain send a daily summary of what they saw: which servers sent mail as your domain and whether it passed DMARC. WeldMail collects these reports for a verified domain and shows them under **DMARC reports**. Only these summaries are read, never the content of your messages.

Reports start once your DMARC record includes WeldSuite's report address. If it does not yet, WeldMail shows the record to replace yours with. The first report usually arrives within a day or two.

| Section | What it shows |
| --- | --- |
| **Pass rate** | The share of mail from your domain that passed DMARC over the **Period** you pick |
| **Sending sources** | Everything that sent mail as your domain. Mark each source **Mine** or **Not mine**. |
| **Failing mail** | Mail that did not pass, grouped by source, with its DKIM and SPF results |
| **Reporting receivers** | The mail providers that sent reports |

Mail sent through WeldMail never passes SPF alignment, because WeldMail uses its own return address. That is expected: it passes DMARC on DKIM.

---

## Make the DMARC policy stricter

The DMARC policy tells receivers what to do with mail that claims to come from your domain but fails the checks. You start with a policy that only watches, and make it stricter in two steps. The label next to **DMARC reports** shows where the domain is:

| Step | Policy | What receivers do with mail that fails |
| --- | --- | --- |
| **Watching** | `none` | Deliver it as usual and send you reports |
| **To spam** | `quarantine` | Put it in the spam folder |
| **Refused** | `reject` | Refuse it |

WeldMail works out from the reports of the last 30 days when the next step is safe. Until then, **DMARC reports** lists what still stands in the way, such as too few days of reports or a sending source that fails:

- **A source that is yours**, such as a newsletter service: set up DKIM for your domain at that service.
- **A source you don't know**: mark it **Not mine**. It then no longer counts, and a stricter policy stops its mail.

When the domain is ready, the owners and admins of the workspace get a notification:

1. Open **DMARC reports** on the domain and copy the suggested record.
2. At your DNS provider, replace the value of the TXT record `_dmarc` with it. Don't add a second record.
3. Back in WeldMail, click **Check DNS**.

From **To spam** to **Refused** takes at least 30 days of good reports.

{% callout title="Before you use a new service" %}
With a stricter policy, mail from a service that isn't set up for your domain lands in spam or is refused. Set up its DKIM before you send with it.
{% /callout %}

---

## Remove a domain

Click **Remove** on the domain and confirm. Mailboxes on the domain stop sending and receiving until the domain is added and verified again.

---

## Next steps

- [Add an email address](/weldmail/connect-account)
- [Shared mailboxes and groups](/weldmail/shared-mailboxes)
- [Sending limits](/weldmail/sending-limits)
