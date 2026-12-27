---
title: WeldHost
description: Connect your domains to WeldSuite and manage their DNS records in WeldHost.
---

WeldHost is where you connect your domains and manage their DNS records, so your website, email and other WeldSuite apps can use them. {% .lead %}

{% figure src="/images/help/weldhost-domains.png" alt="WeldHost domains screen" caption="Your domains in WeldHost, grouped by status." /%}

---

## What WeldHost does

With WeldHost you can:

- Register and buy new domains, paid with Mollie
- Connect a domain you registered elsewhere, after you prove you own it
- Copy its existing DNS records into WeldHost before you switch
- Manage its DNS records from inside WeldSuite
- Forward a domain or a subdomain to another website
- See a domain's status, expiry date and nameservers in one place

Once the domain's nameservers point at WeldHost, you manage its records here instead of at your old DNS provider.

{% callout title="Buying domains" %}
Search a name under **Register Domain** and pay for it with Mollie. The prices in the search are before VAT, or including VAT on a plan for private use. Mollie's payment page shows the total with VAT. See [Register a domain](/weldhost/register-domain).
{% /callout %}

---

## Your domains

Open **WeldHost** from the app rail. **My Domains** lists every domain of the workspace, grouped by status: **Pending**, **Active**, **Expired**, **Suspended** and **Cancelled**. Each row shows the TLD, the registrar, the features and the expiry date. Use the search box or the **Status** filter to find a domain.

Click a domain to open its panel, or choose **Manage Domain** in the row menu to open its full page. Both have the tabs **DNS Records**, **Forwarding**, **SSL certificates**, **Nameservers** and **Settings**, and the details of the domain.

### SSL certificates

An address on your domain that you connect to WeldForms, WeldCommerce or WeldPanel, such as `forms.example.com`, or that you [forward](/weldhost/forward-domain), gets a free SSL certificate from Let's Encrypt. You don't request it: it is issued once the DNS records the app shows are in place, and renewed automatically.

The domain's **SSL certificates** tab lists these addresses with the app, the status and the expiry date. **Waiting for DNS** means a record is still missing; the line below it says which. **Renewal failing** means the certificate still works but couldn't be renewed, usually because the address no longer points at WeldSuite. Owners and admins then get a notification before it expires.

### Remove a domain

Choose **Remove domain** in the row menu or in the menu of the domain's full page (**Delete domain** in its panel). You can remove a domain you connected from elsewhere at any time. The domain is removed from the workspace together with its DNS zone in WeldHost. Nothing is cancelled at the registrar where you registered it. Point the nameservers elsewhere first if the domain must keep working.

A domain connected to WeldReach shows **Used by WeldReach**. Disconnect it in WeldReach before you remove it or change its nameservers.

---

## Before you manage DNS

The [Add DNS records](/weldhost/manage-dns-records) guide assumes your domain is **already connected**. If the **DNS Records** tab is empty and says records appear once the zone is configured, finish connecting the domain first: verify ownership and update the nameservers at your registrar.

Connecting a domain is covered in [Connect external domain](/weldhost/connect-external-domain).

{% callout title="Not sure if you're ready?" %}
Open your domain in WeldHost and check the **Nameservers** tab. When the zone status is **Active**, the nameservers have switched and you can follow the DNS guide.
{% /callout %}

---

## Next steps

- [Connect external domain](/weldhost/connect-external-domain): use a domain you already own
- [Add DNS records](/weldhost/manage-dns-records): point a website, email or verification record at a service
- [Forward a domain](/weldhost/forward-domain): send its visitors on to another website
- [Register a domain](/weldhost/register-domain): buy and renew a domain
