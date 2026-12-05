---
title: Sign in with Keycloak
description: Set up a Keycloak realm so people sign in to your self-hosted WeldSuite with their Keycloak accounts.
---

Connect a Keycloak realm to your self-hosted WeldSuite. People sign in with their Keycloak accounts; WeldSuite keeps the workspaces and their members. {% .lead %}

Read [Sign in with your own identity provider](/self-hosting/own-identity-provider) first for how invitations and memberships work. This guide uses `https://keycloak.example.com` for Keycloak, the realm `acme`, and `https://app.example.com` for the WeldSuite platform.

---

## 1. Create the client

In the Keycloak admin console, open your realm and go to **Clients → Create client**.

1. **Client type:** OpenID Connect. **Client ID:** `weldsuite-platform`.
2. **Client authentication:** off (a public client). **Authentication flow:** Standard flow only.
3. **Valid redirect URIs:** `https://app.example.com/auth/sso-callback`
4. **Valid post logout redirect URIs:** `https://app.example.com/`
5. **Web origins:** `+`
6. Save, then open **Advanced** and set **Proof Key for Code Exchange Code Challenge Method** to `S256`.

---

## 2. Put WeldSuite's API in the audience

Keycloak's access tokens name `account` as their audience unless you add one. Give WeldSuite an audience of its own:

1. Open the client's **Client scopes** tab and click `weldsuite-platform-dedicated`.
2. **Configure a new mapper → Audience.**
3. **Name:** `weldsuite-api audience`. **Included Custom Audience:** `weldsuite-api`. Turn on **Add to access token**.

---

## 3. Make sure addresses are verified

An invitation only binds to an address Keycloak verified (the `email_verified` claim).

- Under **Realm settings → Login**, turn on **Verify email** so people confirm their address by email. This needs the realm's email settings filled in.
- For accounts you create yourself, or import from LDAP or Active Directory, tick **Email verified** on the user, or set it on the user federation provider (**Trust email**).

People who sign up with an address they don't control can't take an invitation sent to someone else.

---

## 4. Configure the chart

```yaml
config:
  auth:
    oidc:
      issuer: "https://keycloak.example.com/realms/acme"
      audience: "weldsuite-api"
      webClientId: "weldsuite-platform"
      accountUrl: "https://keycloak.example.com/realms/acme/account"
  identity:
    provider: oidc
```

The issuer is the realm's URL, exactly as it appears in `https://keycloak.example.com/realms/acme/.well-known/openid-configuration`. With `accountUrl` set, WeldSuite links people to Keycloak's account console when they need to change their profile or confirm their address.

Deploy, open `https://app.example.com`, and sign in. The first person to sign in creates the first workspace.

---

## Mobile and desktop apps

For the WeldSuite mobile and desktop apps, create one more public client each, with PKCE (S256) and the same audience mapper:

| Client | Redirect URIs | Chart value |
| --- | --- | --- |
| `weldsuite-mobile` | `<app scheme>://sso-callback` for each app | `config.auth.oidc.mobileClientId` |
| `weldsuite-desktop` | `http://127.0.0.1/callback` (Keycloak allows any port on a loopback address) | `config.auth.oidc.desktopClientId` |

---

## When sign-in fails

| What you see | Why |
| --- | --- |
| "Token verification failed" right after sign-in | The access token's `aud` doesn't name `weldsuite-api`: check the audience mapper. Or the issuer in the chart differs from the token's `iss` (the scheme, the host and the realm must match). |
| The invitation says to confirm your email address | The account's address isn't verified in Keycloak. |
| The invitation says it is for another address | The person is signed in with a different Keycloak account. |
