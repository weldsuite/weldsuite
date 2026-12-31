---
title: Store and use passwords
description: Add logins, secure notes and cards to WeldPass, generate passwords, keep 2FA codes, and import from another password manager.
---

Add your logins, notes and cards to a vault, then copy or fill them when you need them. Every item keeps its earlier versions. {% .lead %}

---

## The Passwords page

**Passwords** lists every item you can open, grouped by vault: your personal vault first, then your shared vaults by name. The list never shows a password, only the title, the website, the vault and when the item last changed. An icon next to the title shows that a login has a 2FA code or a passkey.

- Search by title with **Search passwords**.
- Filter by **Vault**, **Type** or **Template**.
- Click an item to open it.

---

## Add an item

1. Go to **Passwords** and click **Add item**.
2. Choose the **Type**:
   - **Login**: a website or app account.
   - **Secure note**: text you want to keep safe, such as a licence key or a recovery code.
   - **Card**: a payment card.
3. Optionally pick a **Template**, see [Templates](#templates).
4. Choose the **Vault**. An item in a shared vault is visible to everyone in that vault.
5. Fill in the fields and click **Save**.

{% video src="/videos/help/weldpass-passwords.mp4" poster="/videos/help/weldpass-passwords.jpg" title="How to save a login in WeldPass" caption="Add an item, choose the vault, fill in the website, username and password, and save it." /%}

| Type | Fields |
| --- | --- |
| **Login** | **Title**, **Website**, **Username**, **Password**, **2FA code**, **Notes** |
| **Secure note** | **Title**, **Note** |
| **Card** | **Title**, **Cardholder**, **Card number**, **Expiry**, **Security code**, **Notes** |

The type can't be changed after you create the item.

### Generate a password

Next to **Password**, click **Generate**. Set the length (8 to 64 characters) and whether to use **Uppercase**, **Digits** and **Symbols**. Click the refresh icon for another one, then **Use this password**. The meter under the password shows whether it is **Weak**, **Fair** or **Strong**.

### Add a 2FA code

When a site offers two-factor authentication with an authenticator app, paste the setup key, or the `otpauth://` link, into **2FA code**. WeldPass then makes the one-time codes for you, so the whole team can sign in to a shared account without one person's phone.

### Custom fields

Under **Custom fields**, click **Add field** to store anything else, such as a PIN or a support phone number. Each field has a **Label**, a **Value** and a **Kind**:

| Kind | Shown as |
| --- | --- |
| **Text**, **Multi-line text** | Plain text |
| **Hidden** | Masked until you show it |
| **Link**, **Email**, **Phone** | A link you can open, mail or call |
| **Date** | A date |

An item holds up to 50 custom fields. Use the arrows to change their order.

### Templates

A template starts an item with a set of custom fields. WeldPass has these built in:

| Type | Built-in templates |
| --- | --- |
| **Login** | Server, Database |
| **Secure note** | API key, SSH key, Wi-Fi network, Software licence, Bank account, Identity document |
| **Card** | Card with PIN |

Your workspace can add its own, see [WeldPass settings](/weldpass/settings). Switching to another template keeps the fields you already filled in. The item keeps its own copy of the fields, so later changes to the template don't touch it.

---

## Open, copy and reveal

Click an item to open it. Fields stay masked until you need them:

- Click the eye icon to **Reveal** the item, and again to hide it.
- Use the copy buttons, such as **Copy username**, **Copy password**, **Copy card number** or **Copy security code**. Copying works without revealing the field on screen.
- Click **Open website** to go to the login's site.
- For a login with a 2FA code, click **Show code**. The code shows how many seconds it has left; **Copy code** copies it. When it expires, click **Show code** again.
- Custom fields appear once you reveal the item. **Hidden** ones stay masked until you click the eye icon next to them.

{% figure src="/images/help/weldpass-item.png" alt="An opened login with its username, masked password, website and a Show code button for the 2FA code" caption="An opened login keeps its password masked until you reveal or copy it." /%}

{% callout title="Revealing is recorded" %}
Revealing an item, copying a secret and showing a 2FA code are recorded in the vault's activity, with your name and the time. Managers of a shared vault can read that activity.
{% /callout %}

---

## Edit, move and delete

If you are an editor or manager of the vault, the item has these buttons:

- **Edit**: change the fields. Saving keeps the earlier version in the item's history.
- **Move**: move the item to another vault you can add items to. Moving an item into a shared vault is how you share it, see [Share passwords with vaults](/weldpass/vaults).
- **Delete**: remove the item for everyone in the vault. This can't be undone.

### History

The **History** tab lists the earlier versions of the item. Click **Restore** to go back to one. Restoring saves the old version as a new one, so nothing is overwritten. When you move an item to another vault, its history stays behind.

### Passkeys

A login can hold passkeys saved with the [browser extension](/weldpass/browser-extension). They are listed under **Passkeys** on the item, with when they were created and last used. Deleting a passkey can't be undone: the site no longer accepts it from WeldPass, so make sure you have another way to sign in there.

---

## Import from another password manager

1. Export your passwords from the other password manager as a CSV file.
2. In WeldPass, go to **Passwords** and click **Import**.
3. Choose the vault under **Import into**.
4. Under **Format**, leave **Detect automatically** or choose **LastPass**, **NordPass**, **1Password**, **Bitwarden** or **Chrome / Edge**.
5. Click **Choose file** and pick the CSV (up to 5 MB), or paste its contents under **Or paste the CSV**. The first line must be the header row of the export.
6. Click **Import**.

WeldPass shows how many items it imported, and lists any rows it skipped or warned about, with their line number.

{% callout title="Delete the export file" type="warning" %}
The CSV file holds all your passwords in plain text. Delete it, and empty your computer's trash, once the import is done.
{% /callout %}

WeldPass has no export of password items.

---

## Next steps

- [Share passwords with vaults](/weldpass/vaults)
- [Password health](/weldpass/password-health)
- [Browser extension](/weldpass/browser-extension)
