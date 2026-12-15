---
title: Sequences
description: Send a series of emails and waits to the people you enrol, one by one, without sending each email yourself.
---

A sequence is a series of steps, such as an email, a wait of three days and a follow-up email, that WeldCRM runs for every person you enrol. Use it for onboarding, follow-ups after a demo or a nudge after a quote. {% .lead %}

For cold outreach to people who don't know you yet, use [WeldReach](/weldreach) instead. For newsletters to people who signed up, use [WeldBound](/weldbound).

---

## Create a sequence

1. Click **Sequences** in the WeldCRM sidebar.
2. Click **New sequence**, enter a **Name** (for example Welcome onboarding) and click **Create**.

The sequence opens on **Steps**. A new sequence is a draft until you launch it. The wizard at the top has three parts: **Steps**, **People** and **Settings**.

---

## Add the steps

Build the sequence in the editor, one step after another:

- **Send email**: an email to the enrolled person. The recipient is filled in for you.
- **Delay**: wait for a while before the next step.
- **Condition**: take a different path depending on a value, for example the person's country.

### Personalise the emails

Insert variables to fill in each person's details: First Name, Last Name, Full Name, Email, Phone, Company Name, Job Title, City and Country.

The emails are sent from your WeldMail account: the account you choose as sender in the step, or your default account. The domain of that account must be verified. See [Connect an email account](/weldmail/connect-account).

---

## Enrol people

1. Go to **People** and click **Enroll**.
2. In **Add People to Sequence**, search for people and tick them. You can also create a person from the search.
3. Click the enroll button. It shows how many people you selected, for example **Enroll 3 People**.

A person without an email address can be enrolled, but the sequence cannot email them.

---

## Launch

1. Click **Launch**.
2. Check the **Launch checklist**: steps added, all steps set up and at least one person enrolled.
3. Click **Launch Sequence**.

Each enrolled person starts at the first step.

Use **Pause** to stop the whole sequence for a while, and **Resume** to carry on where it stopped.

---

## Follow the people in a sequence

**People** lists everyone enrolled, with their status (Pending, Active, Paused, Completed, Failed or Unenrolled) and a timeline of the steps they went through. Open the menu on a person to:

- **Pause** or **Resume** the sequence for that person only.
- **Unenroll** them, so they get no more emails.
- **Enroll again** once they have finished, to run the sequence for them a second time.

{% callout title="Emails held back" %}
WeldMail limits how many people a workspace can email. When the limit is reached, a person's next email waits until sending is possible again. An address that bounced or unsubscribed is skipped. See [Sending limits](/weldmail/sending-limits).
{% /callout %}

---

## Settings

Under **Settings**, choose whether to **Get notified when this sequence completes** and **Get notified when this sequence fails**.

To delete a sequence, open its menu on the **Sequences** page and choose **Delete**. People still in it stop receiving its emails.

---

## Next steps

- [Lists, filters and views](/weldcrm/lists-and-views)
- [WeldMail sending limits](/weldmail/sending-limits)
- [WeldCRM overview](/weldcrm)
