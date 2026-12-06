---
title: Signup forms and preferences
description: Let people subscribe through a WeldForms form or a signup form on your own website, with double opt-in, and see the confirmation, unsubscribe and preference pages your subscribers use.
screenshots_todo:
  - file: weldbound-forms-integration.png
    shows: The WeldBound card on a form's Integrations tab, with topics, the email question and the consent question
  - file: weldbound-signup-keys.png
    shows: The Signup keys tab with one key, its topics and allowed websites
  - file: weldbound-preferences-page.png
    shows: The preference page a subscriber sees, with topics to switch on and off
---

People can subscribe themselves, through a WeldForms form or a signup form on your own website. Every signup is confirmed by email before the person receives anything. {% .lead %}

---

## With a WeldForms form

A form can subscribe the people who fill it in and tick a consent box.

1. In the form, add an email question and a **Yes / No** or **Legal / accept** question that people tick to subscribe, for example "Yes, send me the monthly newsletter. I can unsubscribe at any time." Keep this question optional: nobody should have to subscribe to send the form.
2. On the form's **Integrations** tab, open the **WeldBound** card. It is shown when WeldBound is installed.
3. Choose the **Topics**, the **Email question**, and if you have them the **First name question** and **Last name question**.
4. Choose the **Consent question**, and check the **Consent text**: the words the person agrees to. They are kept as proof of consent.
5. Save, and use the **Test run** to check it with the latest response.

Only people who tick the consent question are subscribed. Each of them gets a confirmation email first, and is subscribed once they click the link. Their subscriptions have the source **Signup form**.

The integration acts as the member who set it up. If that member can no longer add WeldBound contacts, it is skipped and the card says why. See [WeldForms integrations](/weldforms/integrations) and [Share a form](/weldforms/share-a-form) to put the form on your website.

---

## On your own website

A **signup key** lets a form on your own website subscribe people to chosen topics, without a login. The key is safe to put in a page: it can only create signups for its own topics, and every signup still has to be confirmed by email.

### Create a key

Open **Settings → Apps → WeldBound**, go to **Signup keys** and click **Create key**:

- **Label (optional)**, for example "Website footer form".
- **Topics**: the topics this key may subscribe people to.
- **Allowed websites (optional)**: one address per line, such as `https://www.example.com`. Browsers on other websites cannot use the key. Leave it empty to allow any website.

Copy the key, which starts with `bpk_`. You can find it in the list later too. **Revoke** stops every form that uses the key straight away; people who already signed up are not affected.

### Send the signups

Your form sends each signup as JSON to `https://<link domain>/public/bound/subscribe`. Your link domain is shown on the **Sending status** tab, as **Link domain**.

| Field | |
| --- | --- |
| `key` | Required. Your signup key. |
| `email` | Required. The address to subscribe. |
| `firstName`, `lastName` | Optional. |
| `topicIds` | Optional. Some of the key's topics, by id. Leave it out to use the key's topics. |
| `consentText` | The words the person agreed to. They are kept in the consent log. |
| `website` | A hidden trap for bots: it must be sent empty. Signups with a value are dropped. |

An example, to adapt to your page:

```html
<form id="newsletter" aria-labelledby="newsletter-title">
  <h2 id="newsletter-title">Get our newsletter</h2>

  <label for="newsletter-email">Email</label>
  <input id="newsletter-email" name="email" type="email" autocomplete="email"
         autocapitalize="none" autocorrect="off" spellcheck="false" required>

  <label for="newsletter-first-name">First name</label>
  <input id="newsletter-first-name" name="firstName" autocomplete="given-name">

  <label for="newsletter-last-name">Last name</label>
  <input id="newsletter-last-name" name="lastName" autocomplete="family-name">

  <input id="newsletter-consent" name="consent" type="checkbox" required>
  <label for="newsletter-consent">Yes, send me the monthly newsletter. I can unsubscribe at any time.</label>

  <!-- A trap for bots: people never see this field, so it stays empty. -->
  <div aria-hidden="true" style="position: absolute; left: -9999px">
    <input name="website" tabindex="-1" autocomplete="off">
  </div>

  <button type="submit">Subscribe</button>
  <p role="status"></p>
</form>

<script>
  const form = document.getElementById('newsletter')
  const status = form.querySelector('[role="status"]')
  const button = form.querySelector('button[type="submit"]')

  form.addEventListener('submit', async (event) => {
    event.preventDefault()
    button.disabled = true
    const data = new FormData(form)
    try {
      const response = await fetch('https://links.example.eu/public/bound/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: 'bpk_your_signup_key',
          email: data.get('email'),
          firstName: data.get('firstName'),
          lastName: data.get('lastName'),
          // topicIds: ['btop_…'],  optional: some of the key's topics
          consentText: document.querySelector('label[for="newsletter-consent"]').textContent,
          website: data.get('website'),
        }),
      })
      if (response.ok) {
        form.reset()
        status.textContent = 'Thank you! Check your inbox and confirm your subscription.'
      } else {
        status.textContent = 'That did not work. Check your email address and try again.'
      }
    } catch {
      status.textContent = 'That did not work. Try again in a moment.'
    } finally {
      button.disabled = false
    }
  })
</script>
```

A signup that is accepted answers `202` with `{ "data": { "status": "pending" } }`: the person now receives a confirmation email. Other answers carry `{ "error": { "code", "message" } }`. Too many signups in a short time, from one IP address or for your workspace, are refused with `429`.

Signups from a signup key always use double opt-in, whatever the **Double opt-in by default** setting says.

---

## What your subscribers see

The pages below are on your link domain. They show your logo and brand colour, and are in the language you chose under **Language of system pages**. Both are set on the **General** tab of the settings, see [Set up WeldBound](/weldbound/get-started#sender-and-postal-address).

### The confirmation email

Comes from your sender, with a link to confirm. The page that opens confirms the subscription and lists the topics. A confirmation link works for 7 days; after that, the page says the link has expired and the person signs up again.

### The unsubscribe page

The unsubscribe link in the footer of every email opens a page that shows the address the email went to. The person can unsubscribe from the email's topic, or from everything, and may give a reason: too many emails, not relevant, never signed up, or another reason.

Mail apps such as Gmail and Apple Mail also show their own unsubscribe button. It unsubscribes the person from the email's topic straight away, without opening a page.

### The preference centre

The preferences link in the footer opens a page with your visible topics and their descriptions. The person switches topics on or off and clicks **Save preferences**, or clicks **Unsubscribe from everything**.

A person can switch a topic back on only if they were subscribed to it before. For a new topic they sign up again. Hidden topics are never shown.

Every change made on these pages is written to the person's consent log, see [Contacts and consent](/weldbound/contacts-and-consent#the-consent-log).

---

## Next steps

- [Contacts and consent](/weldbound/contacts-and-consent)
- [Send a campaign](/weldbound/campaigns)
