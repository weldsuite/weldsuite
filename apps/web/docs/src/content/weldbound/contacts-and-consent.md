---
title: Contacts and consent
description: Subscription statuses, adding a contact with a record of consent, double opt-in, the consent log, unsubscribes, the suppression list and erasing a contact.
screenshots_todo:
  - file: weldbound-contacts.png
    shows: The Contacts page with the topic and status filters and a few contacts with their topics
  - file: weldbound-contact.png
    shows: A contact's page with Subscriptions, Consent log and Recent emails
---

A contact is a person with at least one subscription. A subscription is one person, one topic and one email address, together with a record of how the person agreed. {% .lead %}

---

## Subscription statuses

| Status | What it means | Receives campaigns |
| --- | --- | --- |
| **Waiting for confirmation** | The person was asked to confirm by email and has not done so yet. | No |
| **Subscribed** | The person agreed, and confirmed when double opt-in was used. | Yes |
| **Unsubscribed** | The person, or someone in your team, unsubscribed them from the topic. | No |
| **Bounced** | An email to the address bounced for good. All of the person's subscriptions get this status. | No |
| **Complained** | The person marked one of your emails as spam. All of their subscriptions get this status. | No |

Each subscription also shows its **Source**: **Signup form**, **API**, **Import**, **Checkout**, **Added by hand**, **Preference centre** or **Automation**.

---

## Find a contact

**Contacts** lists everyone with a subscription. Search by name or email, and filter by topic or status. A contact marked **In WeldCRM** is also a person in WeldCRM; the others exist only in WeldBound.

Open a contact to see their **Subscriptions**, the **Consent log** and **Recent emails**: the latest campaigns sent to them, with whether they opened and clicked.

In WeldCRM, a person's page shows a **Marketing** card with their subscriptions and a link to **Open in WeldBound**.

---

## Add a contact

Only add people who agreed to receive your emails.

1. On **Contacts**, click **Add contact**.
2. Enter the **Email address** and, if you like, the **First name** and **Last name**.
3. Choose one or more **Topics**.
4. Under **How did this person give consent?**, describe it, for example "Asked to be added at the trade fair on 12 May". The note is kept in the consent log.
5. Leave **Ask them to confirm by email** on to use double opt-in. Switch it off only when you already have the person's confirmed consent.
6. Click **Add contact**.

If WeldCRM already has a person with that address, WeldBound uses that person. Otherwise it creates one that exists only in WeldBound. An address on the suppression list cannot be added.

To subscribe an existing contact to another topic, open the contact and click **Add subscription**. You record the consent the same way.

---

## Double opt-in

With double opt-in, a new subscriber first receives a confirmation email from your sender. The subscription stays **Waiting for confirmation** until they click the link and confirm. The link works for 7 days; after that, they sign up again.

- **Double opt-in by default** (**Settings → Apps → WeldBound**, **General** tab) decides whether **Ask them to confirm by email** starts switched on. It is on by default.
- Signups from your website through a signup key always use double opt-in, see [Signup forms and preferences](/weldbound/signup-forms).
- Imported contacts are not asked to confirm. The consent statement of the import is their record, see [Import contacts](/weldbound/import-contacts).

Double opt-in proves that the address belongs to the person who signed up, and keeps mistyped and fake addresses off your list.

---

## The consent log

Every contact has a **Consent log**: every change to the person's consent, newest first. Each entry shows what happened (**Asked to confirm**, **Confirmed**, **Subscribed**, **Unsubscribed**, **Marked as bounced**, **Complained** or **Erased**), for which topic, who did it (**the contact**, **a team member** or **WeldBound**), through which source, and when.

Entries are only ever added, never changed. The log is your proof of consent when a subscriber or a regulator asks.

---

## Unsubscribes

People can unsubscribe in several ways, and WeldBound handles each of them by itself:

- **The unsubscribe link** in the footer of every email opens a page where they leave the email's topic, or everything, with an optional reason.
- **The unsubscribe button of their mail app**, which Gmail, Apple Mail, Outlook and others show next to the sender, unsubscribes them from the email's topic straight away.
- **The preference page** lets them switch topics on and off.
- **Marking an email as spam** unsubscribes them from every topic. Their status becomes **Complained**.

Someone in your team can unsubscribe a person too: open the contact and click **Unsubscribe** next to the topic. The change is written to the consent log, and the person can subscribe again later.

Unsubscribing only stops WeldBound email. You can still write to the person one-to-one in WeldMail.

---

## The suppression list

The **Suppressions** tab on **Contacts** lists addresses WeldBound never emails. They cannot be added as a contact or imported either.

- Erased contacts land here by themselves, with the reason **Erased**.
- To add an address yourself, click **Add address**, enter the **Email address** and an optional note, and click **Suppress address**. The reason is **Added by hand**.

Addresses are stored hashed, so the list shows only a masked hint such as `j***@example.com`.

**Remove from list** allows the address again, but it only receives email after it is added as a contact with a record of consent.

---

## Erase a contact

When someone asks you to delete their data, for example under the GDPR's right to erasure:

1. Open the contact.
2. Click **Erase contact**, check the address and confirm.

WeldBound deletes the person's subscriptions, the emails sent to them, and their opens and clicks. The consent log keeps only a hashed record, and the address goes on the suppression list, so it cannot be added again by accident. This cannot be undone.

Erasing in WeldBound does not delete the person in WeldCRM. When the request covers all your data and the contact is **In WeldCRM**, delete the person there as well.

Only owners and admins can erase contacts.

---

## Next steps

- [Import contacts](/weldbound/import-contacts)
- [Signup forms and preferences](/weldbound/signup-forms)
- [Send a campaign](/weldbound/campaigns)
