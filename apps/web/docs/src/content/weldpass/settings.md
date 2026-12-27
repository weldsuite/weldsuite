---
title: WeldPass settings
description: Decide whether phones keep an offline copy of the vaults, revoke phones, manage the templates people start items from, and see how many people have a leaked password.
---

WeldPass's settings are in **Settings → Apps → WeldPass**. They cover offline copies on phones and the templates for new items, and show how many people have a leaked password. {% .lead %}

---

## Who can change them

Everyone who uses WeldPass can open the page. Only people who can **Administer shared vaults** (owners and admins, by default) can change the offline setting and the templates, and see every phone in the workspace. Everyone else sees the settings read-only, with only their own phones and without the **Leaked passwords** tab.

---

## Offline copies on phones

The WeldPass app for iPhone and Android can keep an encrypted copy of the vaults you can open, so your passwords work without a connection and can be filled in other apps.

On the **Offline copies** tab, the switch **Allow offline copies on phones** turns this on or off for the whole workspace. Switching it off wipes the copy on every phone the next time it syncs.

### Devices

Under **Devices** you see the phones that keep an offline copy: their **Name**, **Owner**, **Platform**, **App version**, when they were **Added**, their **Last sync** and their **Status**. A phone is added when someone signs in to the WeldPass app on it.

To cut off a phone, for example one that was lost:

1. Click **Revoke** on its row.
2. Confirm. Its offline copy is wiped the next time it connects.

You can always revoke your own phones. Admins can revoke anyone's.

{% callout title="A lost phone" %}
Revoke the phone here first. If the phone may have been unlocked by someone else, also change the passwords of the most important logins in the vaults its owner could open.
{% /callout %}

---

## Templates

A template gives a new item a ready set of custom fields, such as host, port and user for a server. People pick one under **Template** when they add an item, see [Store and use passwords](/weldpass/passwords#templates).

The **Templates** tab has two lists:

- **Your templates**: the ones made for this workspace. Everyone who uses WeldPass can pick them.
- **Built in**: the ones every workspace has. They can't be changed, but **Duplicate** makes a copy of your own.

### Add a template

1. Click **New template**, or **Duplicate** on an existing one.
2. Enter a **Name** and choose an **Icon** and the **Item type**: **Login**, **Secure note** or **Card**.
3. Under **Fields**, add the fields an item made from this template starts with. Each field has a label and a kind, like a custom field on an item.
4. Click **Save**.

Use **Edit**, **Duplicate** and **Delete** on a template's row to manage it. A workspace can have up to 100 templates of its own.

Items keep their own copy of the fields. Changing or deleting a template changes no item that was made from it; a deleted template is just no longer offered.

---

## Leaked passwords

The **Leaked passwords** tab shows how many people in the workspace have a login with a password from a known data breach, and how many logins that is. It covers every vault, personal ones included, but shows only counts: never which login it is, or whose. Everyone affected sees their own logins in [Password health](/weldpass/password-health#leaked-passwords) and gets a notification.

The numbers appear once **Have I Been Pwned** is switched on in **Settings → Services outside the EU**.

---

## Next steps

- [Store and use passwords](/weldpass/passwords)
- [Share passwords with vaults](/weldpass/vaults)
- [WeldPass overview](/weldpass)
