---
title: Email templates
description: Write emails once in WeldMail and reuse them, with variables such as the recipient's name filled in from WeldCRM.
---

A template is an email you write once and use again: a quote follow-up, a welcome message, directions to your office. Everyone in the workspace who writes mail can use it. {% .lead %}

---

## Create a template

1. Open **Settings → Apps → WeldMail** and choose the **Templates** tab.
2. Click **New template**.
3. Give it a **Name**. You pick templates by this name in the composer; recipients never see it.
4. Write the **Subject** and the **Message**. The toolbar has bold, italic, underline, links, images and variables.
5. Click **Save**.

Click a template in the list to change it. To remove one, open its menu and choose **Delete**. Emails you already sent with it stay as they are.

{% callout title="Who can change templates" %}
Creating, editing and deleting templates needs the matching **Templates** permission in WeldMail, which an owner or admin can give to a role. Without it you can still use every template.
{% /callout %}

---

## Use a template

1. Start a new message, or reply to one.
2. Click the **Insert template** button in the toolbar.
3. Search for the template and click it.
4. If the template asks for values, fill them in and click **Insert template**.

{% figure src="/images/help/weldmail-template.png" alt="The composer with a dialog that asks for the quote number and the due date of the Quote follow-up template" caption="A template that asks for a quote number and a date before it goes in the message." /%}

The template goes in where your cursor is, above your signature. Its subject is used when the message has none yet. You can change everything before you send.

---

## Variables

A variable is a word between double braces, such as `{{first_name}}`. It is replaced by the real value.

| Variable | Filled in with |
| --- | --- |
| `{{first_name}}` | The recipient's first name in WeldCRM |
| `{{last_name}}` | The recipient's last name in WeldCRM |
| `{{full_name}}` | The recipient's full name in WeldCRM |
| `{{company}}` | The recipient's company in WeldCRM |
| `{{email}}` | The address the message goes to |

These are filled in when the message is sent, so you still see them between braces while you write. That works for a message with one address in **To**. If one can't be filled in, WeldMail asks before it sends.

You can also make up your own, such as `{{due_date}}` or `{{quote_number}}`: type them in the subject or the message. WeldMail asks for their values when someone inserts the template.

---

## Next steps

- [Send and reply to email](/weldmail/send-email)
- [Signatures](/weldmail/signatures)
