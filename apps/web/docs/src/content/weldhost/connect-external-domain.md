---
title: Connect external domain
description: Add a domain you already own, prove it is yours, and point its nameservers to WeldHost.
---

Connect a domain registered elsewhere, such as at GoDaddy, Namecheap or TransIP, so you manage its DNS inside WeldHost. The domain stays registered where it is. {% .lead %}

---

## Add the domain

1. Open **WeldHost** and click **External Domains** in the sidebar, or **Add External Domain** above the domains list.
2. Enter the domain name, for example `example.com`.
3. Optionally enter your **Current Registrar**, then click **Continue**.

WeldHost shows the verification record you need to add at your current DNS provider.

{% video src="/videos/help/weldhost-connect-external-domain.mp4" poster="/videos/help/weldhost-connect-external-domain.jpg" title="How to connect an external domain" caption="Add the domain, verify ownership, import existing records and note the nameservers to set at your registrar. The registrar-side steps happen on your registrar's own website and are not shown." /%}

---

## Verify ownership

WeldHost gives you a **TXT** record with a name and a value. Add it at your current DNS provider, wait a minute for it to propagate, then click **Verify ownership**. If the first check fails, wait a moment and try again. WeldHost sets nothing up until the check succeeds.

If you leave before verifying, the domain stays in **My Domains**. Open it: the **DNS Records** tab shows the TXT record again, with a **Verify ownership** button.

---

## Import existing records

WeldHost scans public DNS for the domain and lists the records it found. Keep the ones you want ticked and click the import button, such as **Import 4 records**, to copy them into your new zone. Or choose **Skip for now** and add them later.

The scan finds records on common names only, such as the domain itself, `www` and `mail`. If you use other subdomains, check them on the domain's page after the import.

---

## Point nameservers to WeldHost

After the import step, WeldHost shows its **nameservers**, such as `ns1.weldhost.com`. Set exactly the nameservers it shows at your registrar:

1. Log in to your registrar, where you bought the domain.
2. Find the **Nameservers** or **DNS** settings of the domain.
3. Replace the existing nameservers with the ones WeldHost shows.
4. Save the changes.

Click **Go to domain** to open the domain. Propagation typically takes 10 minutes to a few hours. The domain's **Nameservers** tab shows the zone status, which switches to **Active** once the nameservers have propagated.

---

## Manage DNS

Once the nameservers point at WeldHost, open the domain from **My Domains** and use the **DNS Records** tab. See [Add DNS records](/weldhost/manage-dns-records) for day-to-day record changes.

Auto-renewal and the transfer lock of an external domain stay with your registrar: WeldHost shows them as **Not applicable**. Renew the domain at your registrar.

{% callout title="Keep email working" %}
If the domain already receives email, check that its **MX** and **TXT** (SPF, DKIM and DMARC) records are among the imported records before you switch nameservers, or add them in WeldHost. To send and receive with the domain in WeldMail, create a mailbox on it once the domain is active: WeldMail adds the records that are missing. See [Use your own domain](/weldmail/custom-domain).
{% /callout %}

---

## Next steps

- [Add DNS records](/weldhost/manage-dns-records)
- [WeldHost overview](/weldhost)
