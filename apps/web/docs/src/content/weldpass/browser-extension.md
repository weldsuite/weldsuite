---
title: Browser extension
description: Install the WeldPass extension for Chrome or Edge, sign in, and fill, save and update logins and passkeys on websites.
---

The WeldPass extension brings your logins to the sites where you use them. It fills them in, offers to save new ones, and gives you 2FA codes and strong passwords right in the form. {% .lead %}

---

## Install and sign in

The extension works in Google Chrome and Microsoft Edge.

1. Install **WeldPass** from the Chrome Web Store. In Edge, allow extensions from other stores when Edge asks.
2. Pin it to the toolbar, so the WeldPass button is always visible.
3. Click the WeldPass button and click **Sign in**. A window opens where you sign in with your WeldSuite account.
4. If you are in more than one workspace, choose the workspace whose passwords you want to use.

The extension uses WeldSuite EU (`app.weldsuite.eu`) by default. If your organisation runs its own WeldSuite, see [Use your own server](#use-your-own-server).

You need access to the password manager in the workspace you choose. The keyboard shortcut **Alt+Shift+P** opens the extension; you can change it on your browser's extension shortcuts page.

---

## Fill a login

On a login form, a WeldPass icon appears in the username and password fields.

1. Click the icon. A menu lists the logins saved for this site.
2. Pick one. WeldPass fills in the username and password.

On a two-step login, where the password comes on a second page, WeldPass fills in the username first. Click the icon again on the password page.

You can also fill from the toolbar: click the WeldPass button, find the login under **For** the current site and click **Fill**.

{% callout title="Only on the right site" %}
WeldPass fills a login only on `https://` pages whose site matches the login's website, and only after you pick it. When a login form sits in a frame from another site, the menu names that site, and WeldPass fills it only if it matches the login. The page itself can't read the menu.
{% /callout %}

### 2FA codes

On a one-time-code field, the WeldPass menu offers the current 2FA code of the matching login. Pick it to fill it in.

### New passwords

On a sign-up or change-password form, the WeldPass menu suggests a strong password. Click **Use this password** to fill it in. After you submit the form, WeldPass offers to save the new login.

---

## Save and update logins

After you sign in to a site with a login WeldPass doesn't know, a bar asks **Save login for** the site. Choose the vault and click **Save login**. When you signed in with a changed password, the bar asks whether to **Update** the saved one.

- **Not now** closes the bar.
- **Never for this site** stops the question for that site.

The bar shows the site and username, never the password. A login you just typed is kept in the extension's memory for at most five minutes, until you choose.

To add a login by hand, click the WeldPass button and click **Save login for this site**.

---

## Find and copy a login

Click the WeldPass button to search all your logins. For each login you can **Copy username**, **Copy password**, **Copy 2FA code** or **Open site**.

The extension doesn't clear your clipboard after a copy. Copy something else, or clear it yourself, when you have pasted a password.

The extension only works with logins. Open WeldPass in WeldSuite for secure notes and cards.

---

## Tools

Under **Tools** in the extension:

- **Password generator**: make a strong password with the length and characters you choose, then **Copy** it or **Fill into page**.
- **Password health**: the counts of weak, reused and old passwords, and the logins that need attention. See [Password health](/weldpass/password-health).
- **Data breach scanner**: the logins whose password appears in a known data breach, when your workspace allows the check. See [Leaked passwords](/weldpass/password-health#leaked-passwords).

---

## Passkeys

When a site asks for a passkey, WeldPass offers to sign in with a passkey from your vaults, or to save a new one:

- **Sign in**: pick the passkey for the site. Choose **Use another device or security key** to use the browser's own passkeys instead.
- **Save**: choose where under **Save it to**: add it to an existing login, or **A new login**. Click **Save passkey**.

A saved passkey shows on its login in WeldPass, see [Store and use passwords](/weldpass/passwords#passkeys). Some sites ask WeldPass to confirm it's you; you then sign in to WeldSuite again before the passkey is used.

WeldPass can only use a passkey while you are signed in to WeldSuite. Keep another way to sign in to each site, above all for your WeldSuite account itself.

---

## Settings

Open the account menu in the extension and click **Settings**.

| Setting | What it does |
| --- | --- |
| **Show WeldPass in login fields** | The icon and menu in login, sign-up and 2FA fields. Add sites under it with **Add site** to never show it there. |
| **Offer to save and update logins** | The bar after you sign in. Sites where you chose **Never for this site** are listed here; remove one to be asked again. |
| **Offer WeldPass for passkeys** | When off, sites only get the browser's own passkeys. |
| **WeldSuite server** | The WeldSuite the extension uses. |

**Sign out** is in the account menu and in Settings.

### Use your own server

If your organisation runs its own WeldSuite:

1. In Settings, under **WeldSuite server**, click **Use your own server**.
2. Enter the address of your WeldSuite and click **Connect**.
3. Click **Allow access** and confirm in the browser, so the extension may reach that server and its sign-in page.
4. Sign in there.

**Use WeldSuite EU again** switches back. If the extension says the server doesn't support signing in from the extension yet, ask your administrator.

---

## If filling doesn't work

| Message | What to do |
| --- | --- |
| For your safety, WeldPass only fills on https pages. | The page is not secure. Don't enter the password there. |
| This login belongs to a different site. | The login's **Website** doesn't match this site. Check the address, or edit the login in WeldPass. |
| This browser can't confirm that the menu is visible | Your browser can't check that nothing covers the menu. Use the toolbar button to fill instead. |
| No login form found on this page. | WeldPass found no fields to fill. Copy the username and password from the toolbar instead. |

---

## Next steps

- [Store and use passwords](/weldpass/passwords)
- [Password health](/weldpass/password-health)
- [WeldPass settings](/weldpass/settings)
