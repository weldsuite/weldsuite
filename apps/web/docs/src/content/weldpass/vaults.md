---
title: Share passwords with vaults
description: Create shared vaults in WeldPass, add teammates with a role, move items in, and review who did what.
---

A vault is a group of items with its own members. Everyone has a personal vault; shared vaults let a team keep and use passwords together. {% .lead %}

---

## Personal and shared vaults

| Vault | Who can open it |
| --- | --- |
| **Personal** | Only you. WeldPass creates it the first time you use the password manager. |
| Shared vault | The teammates added to it, each with a role. |

**Vaults** in the sidebar lists the vaults you are in, with **Your role**, the number of **Members** and **Items**, and when each vault last changed. Click a vault to see its items.

{% figure src="/images/help/weldpass-vaults.png" alt="The Vaults page listing a personal vault and four shared vaults with your role, members, items and last change" caption="Vaults lists your personal vault and the shared vaults you are in, with your role in each." /%}

---

## Create a shared vault

1. Go to **Vaults** and click **New vault**.
2. Enter a **Name** and, optionally, a **Description**.
3. Under **Who has access**, choose a teammate, pick their role and click **Add**. Repeat for everyone who needs the vault. You can also add people later.
4. Click **Create vault**.

You are the vault's manager. The vault opens, ready for its first item.

---

## Roles

| Role | What they can do |
| --- | --- |
| **Viewer** | See and copy passwords. |
| **Editor** | Also add, change, move and delete items. |
| **Manager** | Also rename the vault, manage members and see its activity. |

---

## Manage members

1. Go to **Vaults**.
2. Open the actions menu (⋮) of the vault and click **Edit**.
3. On the **Members** tab:
   - Add someone: choose a teammate, choose a role for the new member and click **Add**.
   - Change a role with the menu next to the member.
   - Remove a member with the remove button next to their name. They lose access straight away.

Members who are not managers can open the same settings to see who is in the vault. Anyone in a vault can click **Leave vault** there. After leaving, you lose access until a manager adds you again.

---

## Share an item

Sharing is moving an item into a shared vault:

1. Open the item and click **Move**.
2. Under **Move to**, choose the shared vault.
3. Click **Move item**.

Everyone in that vault can now see the item. The item's version history does not move with it. To add a new item straight to a shared vault, choose that vault under **Vault** when you add it.

---

## Vault activity

Managers see the **Activity** tab in the vault's settings: who created, changed, moved, deleted or restored items, who revealed or copied them, who showed a 2FA code or filled a login with the extension, and who added or removed members. Passwords themselves are never part of the activity.

---

## Rename or delete a vault

On the **Details** tab of the vault's settings, a manager can change the **Name** and **Description** and click **Save**.

To delete the vault, click **Delete vault** on the same tab and confirm. This deletes the vault and every item in it, for all its members. It can't be undone. Move the items you want to keep to another vault first.

---

## For workspace admins

People with **Administer shared vaults** (owners and admins, by default) see every shared vault on the **Vaults** page. A vault they are not in shows **Not a member**: they can manage its members, but can't see its items. To open the items, they add themselves as a member, which is recorded in the vault's activity.

Use this to rescue a vault whose manager has left. Personal vaults never appear here.

---

## Next steps

- [Store and use passwords](/weldpass/passwords)
- [Password health](/weldpass/password-health)
- [WeldPass overview](/weldpass)
