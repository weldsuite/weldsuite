---
title: Signatures
description: Create email signatures with a logo in WeldMail, share them with your team, and add them automatically to new mail, replies, forwards, automations and sequences.
---

A signature is the block with your name, role and contact details at the end of your emails. Make one once and WeldMail adds it for you. {% .lead %}

---

## Create a signature

1. Open **Settings → Apps → WeldMail** and choose the **Signatures** tab.
2. Click **New signature**.
3. Give it a **Name**, such as *Work* or *Sales, Dutch*. You pick signatures by this name in the composer; recipients never see it.
4. Write the signature. The toolbar has bold, italic, underline, links and images.
5. If you have more than one mailbox, choose under **Use with** the mailboxes it belongs to. Leave them all unticked to use it with every mailbox.
6. Click **Save**.

Pasting a signature you copied from another mail program keeps its formatting.

{% figure src="/images/help/weldmail-signature-editor.png" alt="The Edit signature dialog with a logo, the Specific people sharing option, the mailboxes it is used with and the reply position" caption="A signature shared with two people, added automatically to new mail from the sales mailbox." /%}

---

## Add a logo or photo

1. Click the image button in the signature toolbar.
2. Click **Upload an image** and pick a PNG, JPEG, GIF or WebP file of up to 2 MB.

You can also drop an image on the signature or paste one. If the image is already online, enter its web address instead.

WeldSuite hosts the image, so it shows up in your recipients' mail. Images that are pasted into a signature as embedded data are uploaded when you save; most mail programs block embedded images.

---

## Add it automatically

Turn on **Add automatically to new emails** to make a signature your default. WeldMail then adds it whenever you start a new email from one of its mailboxes. To make another signature the default later, click **Make default** next to it.

- **Also add to replies** and **Also add to forwards** decide whether it is added there too.
- You can have one default per mailbox. A personal signature wins over a shared one, and a signature for one mailbox wins over one for every mailbox.

---

## Use a signature while you write

Your default signature is already in a new message. To change it, click the **Signature** button in the toolbar under the message and pick another one, or **No signature** to leave it out of that email. **Manage signatures** takes you to the **Signatures** tab.

The WeldMail mobile apps add your default signature too, and have the same choice in the compose screen.

---

## Choose where it goes in replies

Under **In replies and forwards, put the signature**, choose:

- **Above the quoted message**: right under what you write, before the earlier mail. This is the default.
- **Below the quoted message**: at the very end, after the earlier mail.

---

## Share a signature with your team

A shared signature gives everyone the same layout, for example with the company logo and address. Mail admins can share signatures. Under **Who can use it**, choose:

- **Only me**: a personal signature.
- **Everyone in the workspace**: a company signature.
- **Specific people**: pick the members who may use it, for example the sales team.

Shared signatures are listed under **Shared signatures** and appear in the composer of the people they are for. They can use them but not change them; only mail admins can change or delete them.

**Tags** help you tell many signatures apart. Separate them with commas.

---

## Signatures in automations and sequences

Mail you write yourself gets a signature in WeldMail and in the WeldMail mobile apps. Email sent for you by an automation does not, unless you ask for it:

- In a **WeldConnect** workflow or a **WeldCRM** sequence, open the **Send email** step and turn on **Add signature**. The step adds the sending mailbox's default signature:
  - A workflow sends as the workspace, so it uses a default shared with **Everyone in the workspace**.
  - A sequence uses the default of the person who owns the sequence, or else the one shared with everyone.
- **Drafts** created for you through the API or the MCP server, for example by an AI assistant you connected, get your default signature, so they are ready to send.
- Mail sent through the **public API** gets a signature only when the request asks for one.

---

## Next steps

- [Send and reply to email](/weldmail/send-email)
- [Shared mailboxes and groups](/weldmail/shared-mailboxes)
- [WeldMail overview](/weldmail)
