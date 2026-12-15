---
title: Team and permissions
description: Invite teammates, choose their role, give them access to apps, and set exactly what each role can do.
---

Invite people to your workspace, then decide which apps they can open and what they can do there. {% .lead %}

{% figure src="/images/help/settings-team-members.png" alt="Settings Team Members page listing members with their roles, the Invite Member button and one pending invitation" caption="Team Members lists everyone in the workspace with their role, and the invitations not accepted yet." /%}

You need to be an owner or admin to invite people and change roles.

---

## Invite a teammate

1. Open **Settings** → **Team Members**.
2. Click **Invite Member**. The **Invite Team Members** dialog opens.
3. Enter their **Email** and **Name**, and choose a **Role**.
4. To invite more people at once, click **Add another** and fill in the next row.
5. Click **Send Invites**.

They receive an email with a link to join. The link shows who invited them, to which workspace and with which role. They sign in, or create an account, with the address you invited, and join with one click. See [Join a workspace you were invited to](/getting-started#join-a-workspace-you-were-invited-to).

{% video src="/videos/help/settings-team-and-permissions.mp4" poster="/videos/help/settings-team-and-permissions.jpg" title="How to invite a teammate" caption="Open Settings, Team Members, click Invite Member, fill in the details and send the invite." /%}

### Seats

Every member uses a seat on your plan. When all seats are in use, the dialog says so and offers **Add seats**. See [Plans, billing and credits](/settings/billing-and-credits#seats).

### Pending invitations

Invitations that haven't been accepted yet are listed under **Pending invitations**. An invitation link works once and expires after 14 days. Open the menu next to an invitation to:

- **Resend Invite**: send the email again, for example when the link has expired.
- **Cancel Invite**: withdraw the invitation, so the link no longer works.

---

## Roles

Every member has one workspace role.

| Role | What it allows |
| --- | --- |
| **Owner** | Full control, including billing and deleting the workspace. |
| **Admin** | Full access, and managing members and integrations. |
| **Member** | Using the apps they have access to, and creating and managing their own content. |
| **Viewer** | Viewing workspace content, without changing it. |
| **Custom roles** | Exactly the permissions you give the role. |

The **Team Members** list also marks two special kinds of member:

- **Guest**: an external guest from WeldChat. A guest only sees the channels they are invited to.
- **Employee**: someone who only uses My HR and WeldChat. When WeldHR is installed, you can invite people with the role **Employee (My HR + chat only)**.

### Change someone's role

1. Open **Settings** → **Team Members** and click the member.
2. Choose a new **Workspace Role**.

---

## Give access to apps

Owners and admins automatically have access to every installed app. Everyone else needs the app assigned:

1. Open **Settings** → **Team Members** and click the member.
2. Under **App Access**, switch each app **On** or **Off**.

You can also give access to everyone at once when you install an app, or to everyone with a role. See [Install apps](/getting-started/install-apps#give-your-team-access).

---

## Custom roles

Create a role when the built-in ones don't fit, for example "Support agent" or "Bookkeeper". A workspace can have up to 10 roles.

1. Open **Settings** → **Roles & Permissions** and click **Create Role**.
2. Enter a **Role Name** and a **Description**.
3. Optionally pick a role under **Copy Permissions From (Optional)** to start from its permissions.
4. Click **Create Role**.

**System Roles** (Owner, Admin, Member, Viewer) are built in and can't be changed or deleted. Your own roles are listed under **Custom Roles**.

### Set what a role can do

Permissions are set per app. Some objects appear in several apps: companies, for example, show up in WeldCRM, WeldDesk and WeldMail, so you can let a role see companies in WeldCRM but not in WeldDesk.

1. Open **Settings** → **Roles & Permissions** and click the role.
2. Pick an app, or **Workspace** for settings that don't belong to one app.
3. Tick **Members with this role can open** the app.
4. For each object, choose what the role can do: **View**, **Create**, **Edit**, **Delete** or **Manage**.
5. Click **Save Changes**.

{% figure src="/images/help/settings-role-permissions.png" alt="Editing the Sales team role: WeldCRM selected, Members with this role can open WeldCRM ticked, and View, Create, Edit and Delete ticks per object" caption="A role's permissions are set per app: tick whether the role can open the app, then what it can do with each object." /%}

To fill in an app quickly, use **Grant all**, **Read only** or **Revoke all**, or **Copy from…** to take over another app's settings.

[Custom objects](/weldobjects) get their own permissions in the same editor, one set per object.

{% callout title="What per-app permissions cover" %}
Per-app permissions decide what someone can see and do inside each app's screens. Access that doesn't go through an app screen (integrations, AI assistants and global search) follows the most permissive app: if someone may view companies in WeldCRM, they can read companies that way even when WeldDesk denies it. To keep someone away from an object entirely, deny it in every app.
{% /callout %}

---

## Exceptions for one member

Give one person a permission their role doesn't have, or take one away, without changing the role.

1. Open **Settings** → **Team Members** and click the member.
2. Open the **Permissions** tab and pick an app.
3. Click a permission to change it for this member only. A permission the role doesn't give becomes allowed; one it does give becomes denied. Click again to go back to the role's setting.
4. Click **Save**. **Reset overrides** removes all of this member's exceptions.

A denied permission always wins, even if the role allows it.

---

## Remove someone

1. Open **Settings** → **Team Members**.
2. Open the menu on the member's row and choose **Remove Member**.
3. Confirm with **Remove**.

They lose access to the workspace immediately, and their seat becomes free. Records they created stay in the workspace.

---

## Next steps

- [Install apps](/getting-started/install-apps)
- [Single sign-on](/settings/single-sign-on)
- [Activity log](/settings/activity-log)
- [Settings overview](/settings)
