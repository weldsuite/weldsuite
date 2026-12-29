---
title: WeldPass
description: Keep your team's passwords in shared vaults, fill them in the browser, and store your apps' secrets.
---

WeldPass is the password manager of WeldSuite. Keep logins, 2FA codes, cards and notes in vaults, share them with the right teammates, and fill them in your browser. Developers can keep the secrets of their apps in WeldPass too. {% .lead %}

{% figure src="/images/help/weldpass-passwords.png" alt="The WeldPass Passwords page listing logins, notes and cards grouped by vault, with their site and when they last changed" caption="Passwords lists every item you can open, grouped by vault, without showing a single password." /%}

---

## What you can do

- **Store** logins, secure notes and cards in your personal vault, which only you can open.
- **Share** passwords with teammates in shared vaults, with a role per member.
- **Generate** strong passwords, and keep 2FA codes and passkeys with your logins.
- **Check** which passwords are weak, reused or old.
- **Import** your passwords from LastPass, 1Password, Bitwarden, NordPass, Chrome or Edge.
- **Fill and save** logins on websites with the WeldPass browser extension.
- **Keep app secrets** per project and environment, with an audit log of every change and every reveal.

---

## Where things are

| Sidebar item | What it shows |
| --- | --- |
| **Passwords** | Every item you can open, from all your vaults. This is where WeldPass opens. |
| **Vaults** | Your personal vault and the shared vaults you are in. |
| **Password health** | Leaked, weak, reused and old passwords. |
| **Projects** | The secrets of your apps, for people allowed to read them. |

You only see the pages your role allows. Someone who can use the password manager starts on **Passwords**; someone who only works with app secrets starts on **Projects**.

---

## How WeldPass protects your passwords

- **One sign-in.** WeldPass opens with your WeldSuite account. There is no separate master password to remember or lose.
- **Encrypted at rest.** Every item is stored encrypted. Lists show only titles and websites. A password is decrypted at the moment you reveal, copy, edit or fill it.
- **Every look is recorded.** Revealing an item, copying a password, showing a 2FA code and filling a login are all written to the vault's activity.
- **Personal means personal.** Nobody else can open your personal vault, workspace admins included.
- **No password fingerprints.** The health report is worked out when you open it. WeldPass keeps no hash or hint of your passwords. A check for leaked passwords is off until an admin allows it, and [sends only a small part of a code](/weldpass/password-health#leaked-passwords), never a password.

---

## Permissions

{% callout title="Who can do what" %}
Workspace admins can change these per role, see [Team and permissions](/settings/team-and-permissions). By default:

- **Owners and admins** can use the password manager, start shared vaults and **Administer shared vaults**: see every shared vault and change who is in it. They can also manage app secrets.
- **Members** can use the password manager and start shared vaults. They get no access to app secrets until an admin grants it.
- **Viewers** have no access to WeldPass.

What someone can do inside a shared vault depends on their role in that vault, see [Share passwords with vaults](/weldpass/vaults). Administering a shared vault does not show its passwords: an admin who wants to read them adds themselves as a member, and that is recorded.
{% /callout %}

---

## Guides

| Guide | What it covers |
| --- | --- |
| [Store and use passwords](/weldpass/passwords) | Add logins, notes and cards, the generator, 2FA codes, history, import |
| [Share passwords with vaults](/weldpass/vaults) | Shared vaults, members and roles, moving items, activity |
| [Password health](/weldpass/password-health) | Find and fix leaked, weak, reused and old passwords |
| [Browser extension](/weldpass/browser-extension) | Install, sign in, fill and save logins, passkeys |
| [App secrets](/weldpass/projects) | Projects, environments, .env import and export, audit log |
| [WeldPass settings](/weldpass/settings) | Offline copies on phones, item templates, and how many people have a leaked password |

---

## Next steps

- [Store and use passwords](/weldpass/passwords)
- [Share passwords with vaults](/weldpass/vaults)
- [Browser extension](/weldpass/browser-extension)
