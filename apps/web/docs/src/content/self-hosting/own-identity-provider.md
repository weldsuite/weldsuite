---
title: Sign in with your own identity provider
description: Let people sign in to your self-hosted WeldSuite with Keycloak, Microsoft Entra ID, Authentik or any other OpenID Connect provider, while WeldSuite keeps workspaces and members.
---

A self-hosted WeldSuite can use the identity provider your organization already runs. People sign in there; WeldSuite keeps the workspaces, who is a member of which, and the invitations. {% .lead %}

This is called membership mode. Your provider only answers one question, who is signing in, so it needs no WeldSuite-specific setup beyond an application and an audience. There is nothing for WeldSuite to call at the provider and no directory to sync.

{% callout title="Before you start" %}
You need a WeldSuite install on Kubernetes with the Helm chart, and an OpenID Connect provider that signs its tokens with an asymmetric key (RS256, PS256, ES256 or EdDSA). Step-by-step guides exist for [Keycloak](/self-hosting/keycloak), [Microsoft Entra ID](/self-hosting/entra-id) and [Authentik](/self-hosting/authentik).
{% /callout %}

---

## How it works

- **Signing in.** The platform, the mobile apps and the desktop app send people to your provider's own sign-in page (authorization code with PKCE). Passwords, two-factor authentication, password resets and sessions all stay at your provider.
- **Tokens.** WeldSuite checks every access token against your provider's issuer, its published keys and the audience you configure. The token names the person (`sub`), their email address and name; it doesn't name a workspace.
- **Workspaces.** Every request says which workspace it is for, and WeldSuite checks that the person is a member of it.
- **People.** WeldSuite records a person's name and address from their token the first time they sign in, and keeps the address current after that. A name someone changes in WeldSuite stays.

---

## Invitations

An admin invites people from WeldSuite by email address, and WeldSuite sends the invitation email itself. The invited person opens the link, signs in at your provider, and joins.

They join only when their token says:

1. the same email address the invitation was sent to (capitals don't matter), and
2. that your provider **verified** that address.

Someone signed in with another address, or with an address your provider hasn't verified, sees what to do instead of joining. This is why the verification claim matters: without it, anyone who can set an email address on their own account could take an invitation meant for someone else.

Someone who never signed in can only join through an invitation. Once they have signed in, an admin can also add them directly.

---

## Configure the chart

Set these values in your Helm values file. The guides for each provider say what to fill in.

```yaml
config:
  auth:
    oidc:
      issuer: "https://login.example.com/realms/acme"   # exactly as the provider's tokens say
      audience: "weldsuite-api"                          # what the access token's aud names
      webClientId: "weldsuite-platform"                  # the platform's public client
      workspaceSource: header                            # membership mode (the default with provider oidc)
  identity:
    provider: oidc
```

The optional settings, for providers that need them:

| Value | Environment variable | What it does |
| --- | --- | --- |
| `config.identity.oidc.emailVerifiedClaim` | `OIDC_EMAIL_VERIFIED_CLAIM` | The claim that says the address is verified. Default `email_verified`. |
| `config.auth.oidc.scopes` | `OIDC_SCOPES` | The scopes the apps ask for. Default `openid profile email offline_access`. |
| `config.auth.oidc.audienceScope` | `OIDC_AUDIENCE_SCOPE` | A scope that puts the API in the access token's audience. `{audience}` stands for the first `audience` value. Default: none. |
| `config.auth.oidc.accountUrl` | `OIDC_ACCOUNT_URL` | Where people manage their account at your provider. WeldSuite links to it. Default: no link. |
| `config.auth.oidc.mobileClientId` | `OIDC_MOBILE_CLIENT_ID` | The mobile apps' public client, if people use them. |
| `config.auth.oidc.desktopClientId` | `OIDC_DESKTOP_CLIENT_ID` | The desktop app's public client, if people use it. |

The server refuses to start when the settings can't work together, and says why: for example `signIn: platform` (WeldSuite's own sign-in screens only work with Zitadel), or `workspaceSource: claim`.

---

## The applications at your provider

| Client | Type | Redirect URIs |
| --- | --- | --- |
| Platform (`webClientId`) | Public, authorization code with PKCE (S256) | `https://<platform host>/auth/sso-callback`, and `https://<platform host>/` after sign-out |
| Mobile apps (`mobileClientId`, optional) | Public, PKCE | `<app scheme>://sso-callback` for each app |
| Desktop app (`desktopClientId`, optional) | Public, PKCE | `http://127.0.0.1/callback`, on any port |

The access token must carry `email`, the verification claim, and preferably `given_name` and `family_name` (or `name`).

---

## What stays at your provider

- **Removing someone.** Disabling an account at your provider stops them signing in. Removing them from a workspace is done in WeldSuite's [team settings](/settings/team-and-permissions).
- **Single sign-on connections.** The Enterprise SSO page in WeldSuite's settings is only there when WeldSuite's own provider, WeldID, signs people in. With your own provider, connect other directories there instead.
- **Groups.** Group claims don't make anyone a member yet: people join through an invitation.
