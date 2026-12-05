---
title: Sign in with Authentik
description: Set up an authentik provider and application so people sign in to your self-hosted WeldSuite with their authentik accounts.
---

Connect authentik to your self-hosted WeldSuite. People sign in with their authentik accounts; WeldSuite keeps the workspaces and their members. {% .lead %}

Read [Sign in with your own identity provider](/self-hosting/own-identity-provider) first for how invitations and memberships work. This guide uses `https://authentik.example.com` for authentik and `https://app.example.com` for the WeldSuite platform.

---

## 1. Create the provider

In the authentik admin interface, go to **Applications → Providers → Create** and pick **OAuth2/OpenID Provider**.

1. **Name:** WeldSuite. **Authorization flow:** the implicit consent flow (`default-provider-authorization-implicit-consent`).
2. **Client type:** Public. Note the **Client ID**.
3. **Redirect URIs:** `https://app.example.com/auth/sso-callback` and `https://app.example.com/`, both strict.
4. **Signing Key:** pick a certificate, such as `authentik Self-signed Certificate`. Without one, authentik signs tokens with a shared secret, which WeldSuite refuses.
5. Under **Advanced protocol settings**, keep the scopes `openid`, `email` and `profile`, and add `offline_access` so sessions last.

---

## 2. Create the application

Go to **Applications → Applications → Create**: name WeldSuite, slug `weldsuite`, provider WeldSuite. Restrict who may use it with a policy or group binding if you like.

The issuer is then `https://authentik.example.com/application/o/weldsuite/`, **with** the trailing slash.

---

## 3. Decide when an address counts as verified

An invitation only binds to an address authentik reports as verified (`email_verified`). Look at what your authentik version sends: open **Customization → Property Mappings** and the mapping for the `email` scope.

- If it sends `email_verified: false` for everyone, nobody can accept an invitation.
- If it sends `true` for everyone while people can change their own address in their user settings, anyone could take an invitation meant for someone else.

Create a mapping of your own (**Create → Scope Mapping**, scope name `email`) that says `true` only for addresses you trust, and select it on the provider instead of the default one. For example, when an enrollment flow with an email verification stage sets the user attribute `email_verified`:

```python
return {
    "email": request.user.email,
    "email_verified": request.user.attributes.get("email_verified", False),
}
```

If addresses come from your directory (LDAP, Active Directory) and people can't change them, returning `True` is fine.

---

## 4. Configure the chart

```yaml
config:
  auth:
    oidc:
      issuer: "https://authentik.example.com/application/o/weldsuite/"
      audience: "<client id>"
      webClientId: "<client id>"
      accountUrl: "https://authentik.example.com/if/user/"
  identity:
    provider: oidc
```

authentik names the client ID as the token's audience. Deploy, open `https://app.example.com`, and sign in.

---

## Mobile and desktop apps

Use the same provider: it is a public client, and WeldSuite checks one issuer. Add their redirect URIs to it, and set the chart values to the same client ID.

| App | Redirect URI | Chart value |
| --- | --- | --- |
| Mobile apps | `<app scheme>://sso-callback` for each app (strict) | `config.auth.oidc.mobileClientId: "<client id>"` |
| Desktop app | `^http://127\.0\.0\.1:\d+/callback$` (regex: the app picks a free port) | `config.auth.oidc.desktopClientId: "<client id>"` |

---

## When sign-in fails

| What you see | Why |
| --- | --- |
| "Token verification failed" right after sign-in | No signing key is selected on the provider (step 1), or the issuer in the chart lacks the trailing slash. |
| The invitation says to confirm your email address | Your `email` mapping sends `email_verified: false` for this person (step 3). |
| The invitation says it is for another address | The person is signed in with an authentik account that has a different address. |
