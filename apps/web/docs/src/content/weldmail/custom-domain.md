---
title: Use your own domain
description: Add your domain to WeldMail, publish its DNS records, catch mail to unknown addresses and read DMARC reports.
---

Send and receive WeldMail on your own domain, such as `you@yourcompany.com`. You add the domain, publish a few DNS records at your DNS provider, and create mailboxes on it once WeldMail has found them. {% .lead %}

{% callout title="WeldMail becomes the domain's mail provider" type="warning" %}
Receiving a domain's mail in WeldMail means pointing its MX record at WeldMail. From then on, all mail for that domain arrives in WeldMail, and mailboxes at your previous provider stop receiving. Create the WeldMail mailboxes you need before you switch.
{% /callout %}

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

If your domain's DNS is managed in WeldHost, add the records in its **DNS Records** tab. See [Add DNS records](/weldhost/manage-dns-records).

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

When the reports show it is safe, WeldMail suggests a stricter DMARC policy with the record to use. Until then it lists what still stands in the way, such as a source you have not marked or too few days of reports.

Mail sent through WeldMail never passes SPF alignment, because WeldMail uses its own return address. That is expected: it passes DMARC on DKIM.

---

## Remove a domain

Click **Remove** on the domain and confirm. Mailboxes on the domain stop sending and receiving until the domain is added and verified again.

---

## Next steps

- [Add an email address](/weldmail/connect-account)
- [Shared mailboxes and groups](/weldmail/shared-mailboxes)
- [Sending limits](/weldmail/sending-limits)
