---
title: Sign in with Microsoft Entra ID
description: Register WeldSuite in Microsoft Entra ID so people sign in to your self-hosted WeldSuite with their work accounts.
---

Let people sign in to your self-hosted WeldSuite with their Microsoft work accounts. One app registration in Microsoft Entra ID is enough; WeldSuite keeps the workspaces and their members. {% .lead %}

Read [Sign in with your own identity provider](/self-hosting/own-identity-provider) first for how invitations and memberships work. This guide uses `https://app.example.com` for the WeldSuite platform.

{% callout title="You need" %}
An Entra ID role that can register applications and grant admin consent, such as Application Administrator. Everyone who will be invited needs an email address on their Entra account, at a domain your tenant has verified.
{% /callout %}

---

## 1. Register the application

In the Microsoft Entra admin center, go to **Identity → Applications → App registrations → New registration**.

1. **Name:** WeldSuite. **Supported account types:** Accounts in this organizational directory only.
2. **Redirect URI:** platform **Single-page application (SPA)**, `https://app.example.com/auth/sso-callback`.
3. Register, and note the **Application (client) ID** and the **Directory (tenant) ID**.
4. Under **Authentication**, add `https://app.example.com/` as a second SPA redirect URI, for after sign-out.

---

## 2. Expose an API for WeldSuite's backend

WeldSuite's backend checks access tokens issued for this same application.

1. Open **Expose an API**, set the **Application ID URI** to the suggested `api://<client id>`, and save.
2. **Add a scope:** name `access_as_user`, **Who can consent:** Admins and users, with a display name and description such as "Use WeldSuite as you".
3. Open **Manifest** and set the access token version to 2: `"requestedAccessTokenVersion": 2` under `api` (in the older manifest format the key is `accessTokenAcceptedVersion`). Save.

Version 2 tokens name the client ID as their audience and `https://login.microsoftonline.com/<tenant id>/v2.0` as their issuer, which is what WeldSuite checks.

---

## 3. Add the claims WeldSuite reads

Entra ID leaves the email address and the names out of access tokens unless you ask for them, and it never sends `email_verified`.

1. Open **Token configuration → Add optional claim**, token type **Access**.
2. Tick `email`, `given_name`, `family_name` and `xms_edov`. Accept the prompt to add the Microsoft Graph `email` and `profile` permissions.

`xms_edov` is `true` when the address's domain is one your tenant verified. WeldSuite uses it as the verification claim, so an invitation binds to a work address and not to an address someone typed into a guest account.

---

## 4. Grant consent

Open **API permissions**:

1. **Add a permission → My APIs → WeldSuite**, delegated `access_as_user`.
2. Check that Microsoft Graph's `openid`, `profile`, `email` and `offline_access` are listed; add the ones that aren't.
3. **Grant admin consent** for your tenant, so people aren't asked on their first sign-in.

---

## 5. Configure the chart

Replace `<tenant id>` and `<client id>` with the IDs from step 1.

```yaml
config:
  auth:
    oidc:
      issuer: "https://login.microsoftonline.com/<tenant id>/v2.0"
      audience: "<client id>"
      webClientId: "<client id>"
      audienceScope: "api://{audience}/access_as_user"
      accountUrl: "https://myaccount.microsoft.com"
  identity:
    provider: oidc
    oidc:
      emailVerifiedClaim: xms_edov
```

`audienceScope` is the scope from step 2: WeldSuite fills in the client ID for `{audience}`. Deploy, open `https://app.example.com`, and sign in with a work account.

---

## Mobile and desktop apps

Add redirect URIs to the same registration under **Authentication**, as a **Mobile and desktop applications** platform:

| App | Redirect URI | Chart value |
| --- | --- | --- |
| Mobile apps | `<app scheme>://sso-callback` for each app | `config.auth.oidc.mobileClientId: "<client id>"` |
| Desktop app | `http://127.0.0.1/callback` (Entra ID allows any port on the loopback address) | `config.auth.oidc.desktopClientId: "<client id>"` |

---

## When sign-in fails

| What you see | Why |
| --- | --- |
| "Token verification failed" right after sign-in | The token is a version 1 token: its issuer starts with `https://sts.windows.net/`. Set `requestedAccessTokenVersion` to 2 (step 2). Or `audienceScope` is missing, and the token was issued for Microsoft Graph instead of WeldSuite. |
| The invitation says to confirm your email address | The account's address is at a domain the tenant didn't verify, or `xms_edov` isn't in the access token (step 3). |
| The invitation says it is for another address | The person's Entra account has a different email address than the one invited, or none. Set it on the user in Entra ID. |
