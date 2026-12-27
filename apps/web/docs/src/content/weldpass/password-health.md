---
title: Password health
description: Find the leaked, weak, reused and old passwords in your WeldPass vaults and change them.
---

**Password health** checks the passwords of the logins in every vault you are in, and lists the ones that need attention. It never shows a password. {% .lead %}

{% figure src="/images/help/weldpass-health.png" alt="The Password health page listing logins that need attention, grouped under Leaked, Weak and Reused, with their site, vault and when the password last changed" caption="Password health groups the logins that need attention, the most serious first." /%}

---

## What is checked

| Issue | Meaning |
| --- | --- |
| **Leaked** | The password appears in a known data breach, so others can guess it. Checked only when your workspace allows it, see [Leaked passwords](#leaked-passwords). |
| **Weak** | The password is short or predictable, so it is easy to guess. |
| **Reused** | The same password is used for more than one login. The list says on how many. |
| **Old** | The password has not changed for more than a year. |

Only logins that have a password are checked. Reuse is counted across the vaults you can open, so a password a teammate also uses in a vault you are not in doesn't count.

WeldPass works the report out each time you open it. It keeps no fingerprint or hint of your passwords to do this.

---

## Leaked passwords

WeldPass can check whether a saved password appears in a known data breach. It asks **Have I Been Pwned**, a service in Australia that lists hundreds of millions of leaked passwords.

The check is off until an owner or admin allows it:

1. Go to **Settings → Services outside the EU**.
2. Switch on **Have I Been Pwned** and confirm that data leaves the EU.

Your passwords never leave WeldPass. It turns each one into a code (a SHA-1 hash) and sends only the first five characters of it, which hundreds of other passwords share. It compares the rest itself, and stores neither the code nor the result. Email addresses are not checked.

When a password has leaked:

- **Password health** counts the login under **Leaked**.
- The login has a red shield in the **Passwords** list. When you open it, it says **This password has leaked**, with a **Change password** button.
- WeldPass checks again every week and sends you a notification when more of the logins you can open have a leaked password, with a reminder once a month.

If the service doesn't answer for every password, the page says that not every password could be checked. A login without a warning may then still have leaked.

People who can **Administer shared vaults** also see how many teammates are affected, see [WeldPass settings](/weldpass/settings#leaked-passwords).

---

## Work through the list

1. Click **Password health** in the sidebar.
2. Under **Needs attention**, the logins are grouped under **Leaked**, **Weak**, **Reused** and **Old**, by their most serious issue. Each row shows the issues, the site, the vault and when the password last changed.
3. Click a login to open it, then **Edit** (or **Change password** on a leaked one) to set a new password. Use **Generate** for a strong one, see [Store and use passwords](/weldpass/passwords#generate-a-password).
4. Change the password on the website itself too, then save the item in WeldPass.

When nothing needs attention, the page says that all passwords look healthy.

{% callout title="Shared logins" %}
To change a password in a shared vault you need the **Editor** or **Manager** role in that vault. Viewers can open the login but not edit it.
{% /callout %}

---

## In the browser extension

The WeldPass browser extension shows the same report under its tools, with the number of logins checked, healthy, weak, reused and old. **Data breach scanner**, also under its tools, lists the logins with a leaked password. **Fix in WeldSuite** opens this page in WeldSuite. See [Browser extension](/weldpass/browser-extension).

---

## Next steps

- [Store and use passwords](/weldpass/passwords)
- [Share passwords with vaults](/weldpass/vaults)
