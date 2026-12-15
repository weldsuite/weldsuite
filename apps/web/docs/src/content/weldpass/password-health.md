---
title: Password health
description: Find the weak, reused and old passwords in your WeldPass vaults and change them.
---

**Password health** checks the passwords of the logins in every vault you are in, and lists the ones that need attention. It never shows a password. {% .lead %}

---

## What is checked

| Issue | Meaning |
| --- | --- |
| **Weak** | The password is short or predictable, so it is easy to guess. |
| **Reused** | The same password is used for more than one login. The list says on how many. |
| **Old** | The password has not changed for more than a year. |

Only logins that have a password are checked. Reuse is counted across the vaults you can open, so a password a teammate also uses in a vault you are not in doesn't count.

WeldPass works the report out each time you open it. It keeps no fingerprint or hint of your passwords to do this.

---

## Work through the list

1. Click **Password health** in the sidebar.
2. Under **Needs attention**, the logins are grouped under **Weak**, **Reused** and **Old**, by their most serious issue. Each row shows the issues, the site, the vault and when the password last changed.
3. Click a login to open it, then **Edit** to set a new password. Use **Generate** for a strong one, see [Store and use passwords](/weldpass/passwords#generate-a-password).
4. Change the password on the website itself too, then save the item in WeldPass.

When nothing needs attention, the page says that all passwords look healthy.

{% callout title="Shared logins" %}
To change a password in a shared vault you need the **Editor** or **Manager** role in that vault. Viewers can open the login but not edit it.
{% /callout %}

---

## In the browser extension

The WeldPass browser extension shows the same report under its tools, with the number of logins checked, healthy, weak, reused and old. **Fix in WeldSuite** opens this page in WeldSuite. See [Browser extension](/weldpass/browser-extension).

---

## Next steps

- [Store and use passwords](/weldpass/passwords)
- [Share passwords with vaults](/weldpass/vaults)
