---
title: Add DNS records
description: A step-by-step guide to adding DNS records for your website and email in WeldHost.
---

Add, edit and delete DNS records for a domain that is already connected in WeldHost. {% .lead %}

{% callout title="Before you start" %}
Your domain must be connected, with its nameservers pointing at WeldHost, before records can be added and take effect. See the [WeldHost overview](/weldhost) if the **DNS records** tab is not ready yet.
{% /callout %}

---

## Open the DNS records

1. Open **WeldHost** in WeldSuite.
2. Go to **My domains**.
3. Click the domain you want to configure.
4. Open the **DNS records** tab.

{% figure src="/images/help/dns-navigation.png" alt="Navigate to the DNS records of a domain" caption="Open My domains, pick your domain, then switch to the DNS records tab." /%}

You see the records with their type, name, value and TTL, a search box and type filters. For more room, choose **Open full page** in the panel's menu, or **Manage domain** in the row menu of the domains list.

---

## Add a record

{% video src="/videos/help/weldhost-manage-dns-records.mp4" poster="/videos/help/weldhost-manage-dns-records.jpg" title="How to add a DNS record" caption="Select your domain, open the DNS records tab, click Add record, fill in type, name and value, then save." /%}

1. Click **Add record**.
2. Choose a **Type**.
3. Enter the **Name**: `@` for the domain itself (for example `example.com`), or a prefix such as `www` or `mail`.
4. Enter the **Value**: an IP address, a hostname or text, depending on the type.
5. Leave the **TTL** at its default unless your provider asks for another value. It is in seconds, from 1 to 86400. Records with the same type and name share one TTL, so a record you add next to an existing one takes the TTL that is already there.
6. For **MX** and **SRV** records, set the **Priority** (0 to 65535).
7. Save the record.

{% figure src="/images/help/dns-add-record.png" alt="Add a new DNS record form" caption="Fill in the type, name and value your service provider gave you, then save." /%}

{% callout title="Tip" %}
If you're not sure what to enter, check the instructions from your website host, email provider or verification service. They usually tell you the exact type, name and value to use.
{% /callout %}

---

## Supported record types

| Type | Typical use |
| --- | --- |
| **A** | Point a name at an IPv4 address |
| **AAAA** | Point a name at an IPv6 address |
| **CNAME** | Alias a name to another hostname |
| **MX** | Mail servers for the domain (includes priority) |
| **TXT** | Verification strings, SPF, DKIM, DMARC and other text |
| **NS** | Delegate a subdomain to other nameservers |
| **SRV** | Service discovery (includes priority) |
| **CAA** | Restrict which certificate authorities may issue certificates |

{% figure src="/images/help/dns-record-types.png" alt="DNS record type selector" caption="Choose the record type that matches what your provider asked for." /%}

---

## Edit or delete a record

- **Edit**: click the pencil on the row, change the fields and save.
- **Delete**: click the trash can on the row, then confirm. The dialog names the type and name of the record you are removing.

If the edit and delete buttons are greyed out, the record is locked (see below). If you cannot add or change any record, your role does not allow it; ask a workspace admin.

---

## Locked records

Some records are managed by WeldSuite for other apps. Those rows carry a lock badge, such as **Locked**, **Used by WeldMail** or **WeldReach**. Hover over the badge to see why the record is locked.

- You cannot edit or delete locked records here.
- To change them, use the app that manages them. For a domain used by WeldReach, disconnect it in WeldReach first.

{% figure src="/images/help/dns-locked.png" alt="Locked DNS record with lock badge" caption="Locked records are managed by another app. Change them there." /%}

---

## Find records

- Use the **search** box to match on name, value or type.
- Use the **Type** filter to show only certain record types, or **All**.
- On the domain's full page, use the **Lock** filter to show only **Locked** or **Unlocked** records.

If nothing matches, clear the filters or broaden the search.

---

## Examples

These examples use `example.com`. Replace it with your domain. The values are examples; use the IP addresses or hostnames your service gives you.

### Main website address (A record)

| Field | Value |
| --- | --- |
| Type | A |
| Name | `@` |
| Value | `203.0.113.10` |
| TTL | `3600` |

### www address (CNAME)

| Field | Value |
| --- | --- |
| Type | CNAME |
| Name | `www` |
| Value | `example.com` |
| TTL | `3600` |

### Verification (TXT)

| Field | Value |
| --- | --- |
| Type | TXT |
| Name | `@` (or the host your provider specifies) |
| Value | `verification-token=…` |
| TTL | `3600` |

After you save, allow a short time for DNS to update. Most changes are visible quickly once the domain is active in WeldHost.

---

## Next steps

- [Connect external domain](/weldhost/connect-external-domain)
- [WeldHost overview](/weldhost)
