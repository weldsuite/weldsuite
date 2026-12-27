---
title: Forward a domain
description: Send the visitors of a domain or subdomain on to another website with WeldHost.
---

Forward an old domain, a spelling variant or a subdomain to the website you want people to see. WeldHost sets the DNS records and the certificate for you. {% .lead %}

{% callout title="Before you start" %}
WeldHost must manage the domain's DNS: its nameservers point at WeldHost. See [Connect external domain](/weldhost/connect-external-domain) if you registered the domain elsewhere. If a domain has no **Forwarding** tab, forwarding is not available on your WeldSuite server.
{% /callout %}

---

## Add a forward

1. Open **WeldHost**, go to **My Domains** and click the domain.
2. Open the **Forwarding** tab and click **Add forward**.
3. Under **Forward from**, leave the field empty to forward the domain itself, or enter a name such as `shop` for `shop.example.com`.
4. For the domain itself, keep **Also forward www** ticked to forward both addresses.
5. Under **Forward to**, enter the address visitors should end up at.
6. Choose the **Type**, and whether to **Keep the path**.
7. Click **Add forward**.

{% figure src="/images/help/domain-forwarding-add.png" alt="Form to forward a domain" caption="Forward the domain and its www address to your website." /%}

To send several domains to the same website, add a forward on each of them.

### Permanent or temporary

| Type | Use it when |
| --- | --- |
| **Permanent (301)** | The address has moved for good. Search engines move on to the new address. |
| **Temporary (302)** | You will use the address again later. Search engines keep the old address. |

Browsers remember a permanent forward for up to an hour. If you change it, someone who visited just before may still see the old target until then.

### Keep the path

With **Keep the path** on, a visit to `example.com/about?ref=mail` goes to `/about?ref=mail` on the new address. With it off, every page goes to exactly the address you entered.

---

## If the address already points somewhere

When DNS records already point the address at a website or service, WeldHost shows those records first. Click **Replace and forward** to replace them. The website or service at that address stops working there. Your email records are not changed.

---

## Check the status

{% figure src="/images/help/domain-forwarding.png" alt="Forwards of a domain with their status" caption="Each forward shows its status. A new one also shows its DNS and certificate." /%}

| Status | Meaning |
| --- | --- |
| **Setting up** | The DNS records are spreading or the certificate is being issued. This usually takes a few minutes, sometimes up to an hour. |
| **Active** | Visitors are forwarded, over `http` and `https`. |
| **Needs attention** | The certificate could not be issued. The reason is shown below the address. |

**Changed elsewhere** next to **DNS** means that the forwarding records were changed or removed on the **DNS Records** tab. Click **Check again** to put them back and check the forward now.

---

## Change or remove a forward

- **Edit** changes the target, the type or the path setting. It applies to new visits right away.
- **Remove** ends the forward and removes its DNS records. The address stops working until you point it somewhere else.

You need permission to change DNS records for this. Ask a workspace admin if the buttons are missing.

---

## Next steps

- [Add DNS records](/weldhost/manage-dns-records)
- [WeldHost overview](/weldhost)
