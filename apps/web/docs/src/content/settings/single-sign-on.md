---
title: Single sign-on
description: Let your team sign in to WeldSuite through your own identity provider, such as Microsoft Entra ID, Okta or Google Workspace, over OpenID Connect or SAML.
---

With single sign-on, people with an email address at your company's domains sign in to WeldSuite through your own identity provider instead of a WeldSuite password. {% .lead %}

Single sign-on works with any identity provider that speaks **OpenID Connect** or **SAML 2.0**, such as Microsoft Entra ID, Okta and Google Workspace.

{% callout title="Before you start" %}
- You need to be an owner or admin. Other members can view the settings but not change them.
- Single sign-on must be included in your workspace's plan. If it isn't, the page says **Single sign-on is not included in this workspace's plan.**
- You need access to your identity provider's admin console and to the DNS of your email domain.
{% /callout %}

Open **Settings** → **Single sign-on**. The status at the top shows **Active**, **Off** or **Not set up**. Setting it up takes three steps.

---

## Step 1: Connect your identity provider

Choose the **Protocol**: **OpenID Connect** or **SAML 2.0**.

### OpenID Connect

1. In your identity provider, create an OpenID Connect application of the web type.
2. In WeldSuite, fill in:
   - **Name**: shown to your team when they sign in, for example "Microsoft Entra ID".
   - **Issuer URL**: the https:// address of your identity provider.
   - **Client ID** and **Client secret** of the application.
   - **Extra scopes**, if your identity provider needs them. This is optional.
3. Switch on **Trust the email addresses this provider sends** for providers that don't mark email addresses as verified, such as Microsoft Entra ID. Only addresses at your verified domains are accepted either way.
4. Click **Connect identity provider**.
5. Under **Register this redirect URI**, copy the **Redirect URI** and add it as a redirect (callback) URI of the application in your identity provider.

### SAML 2.0

1. In your identity provider, create a SAML application, for example an enterprise application in Microsoft Entra ID or a custom SAML app in Google Workspace.
2. Under **Identity provider metadata**, choose **From a URL** and paste the metadata URL, or **Upload a file** with the metadata XML (at most 256 KB).
3. Connect the identity provider.
4. Under **Register these in your identity provider**, copy the **Entity ID (identifier)** and the **Reply URL (assertion consumer service URL)** into the SAML settings of your application, or give it **Our metadata URL**.

SAML doesn't say whether an email address is verified, so keep **Trust the email addresses this provider sends** on for SAML. When your identity provider changes its signing certificate, click **Fetch metadata again**.

Sign-in through your identity provider fails until the redirect URI, or the entity ID and reply URL, are registered there.

---

## Step 2: Verify your domains

Add the domains of your team's email addresses, the part after the @, and prove that you own each one.

1. Enter the **Domain**, for example `acme.com`, and click **Add domain**.
2. Add the TXT record WeldSuite shows at the DNS host of that domain. If your domain is in WeldHost, see [WeldHost](/weldhost).
3. Click **Verify**.

DNS changes can take a while to show up. If WeldSuite says **Record not found**, try again later. You can't use a public email domain, and a domain can be used for single sign-on by one workspace only.

---

## Step 3: Sign-in settings

1. Switch on **Single sign-on**. People at your verified domains are now sent to your identity provider when they sign in.
2. Keep the settings tab open and test the sign-in in a private browser window. If it fails, come back and switch single sign-on off.
3. Choose the **Role for new members**: **Admin**, **Member** or **Viewer**. People who sign in through your identity provider and aren't in the workspace yet join with this role. Existing members keep their role.
4. Optionally switch on **Require single sign-on for these domains**. People at your verified domains can then only sign in through your identity provider, not with a password or another method.

{% callout title="Keep a way back in" type="warning" %}
If you require single sign-on and your identity provider is down or set up wrongly, nobody at your domains can sign in, admins included. Keep at least one admin whose email address is outside these domains.
{% /callout %}

---

## Remove single sign-on

Click **Remove connection** under step 1. Single sign-on stops and the domains are removed with the connection. People who only signed in through your identity provider then need another way to sign in, such as setting a password in their WeldID account.

---

## Next steps

- [Team and permissions](/settings/team-and-permissions)
- [Your profile and preferences](/getting-started/your-profile#password-and-security)
- [Settings overview](/settings)
