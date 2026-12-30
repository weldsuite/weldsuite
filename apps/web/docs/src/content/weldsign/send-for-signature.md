---
title: Send a document for signature
description: Create a WeldSign request, add documents and recipients, place the signature fields and send it.
---

A request is prepared on one page: the documents on the left, with the fields on their pages, and the request's details on the right. {% .lead %}

{% video src="/videos/help/weldsign-send-for-signature.mp4" poster="/videos/help/weldsign-send-for-signature.jpg" title="How to send a document for signature" caption="Create a request, add the PDF and the person who signs, place the Signature field and click Send." /%}

{% figure src="/images/help/weldsign-request-editor.png" alt="A draft service agreement with Signature and Date signed fields placed for two signers in their own colours, and the Documents, Recipients and Fields sections on the right" caption="A draft request: the PDF with its fields on the left, and the documents, recipients and fields on the right." /%}

---

## Create the request

1. In WeldSign, click **New request**. A draft named **Untitled request** opens.
2. Click the title at the top and give the request a name. Signers see it in their email.

Your changes are saved as you make them, except the document you write. That is saved with **Save** at the top.

The panel on the right has four sections: **Documents**, **Recipients**, **Fields** and **Settings**. For advanced or qualified signatures, the credits the request takes are shown under them.

---

## Add documents

A new request opens with a blank page, so you can write the document right away. Or click **Import** at the top to use PDFs you already have:

| Choice | What it does |
| --- | --- |
| **From your computer** | Uploads PDFs. You can also drag them onto the page |
| **From WeldDrive** | Copies PDFs from WeldDrive. Later changes in WeldDrive do not affect the request |

To add more documents later, click **Add document** under **Documents** and choose **Write a document**, **From your computer** or **From WeldDrive**.

| Limit | Value |
| --- | --- |
| File type | PDF only |
| Size | Up to 25 MB per file |
| Files per request | At most 10 |

The documents are signed in the order shown. Use **Move up** and **Move down** to change it, or **Remove** to take a document out, with the fields placed on it.

### Write a document

The page works as in WeldDocs, with headings, lists, tables, pictures and page numbers.

1. Write the document on the blank page.
2. Click **Save** at the top. The document becomes a PDF in the request, ready for its fields. It is named after the request, or after its first line while the request has no name.

What you write is kept once you save it, so WeldSign asks before you leave without saving. When you add another PDF first, what you wrote is saved with it.

A further document you write opens on a page of its own. There you can change its name at the top, and **Add to request** saves it.

To change the document later, click **Edit** above its pages, make your changes and click **Save**. The fields stay where they were on the page, so check that they are still in the right place. Fields that no longer fit, because their page is gone or smaller, are removed, and WeldSign tells you how many. You can edit a document until the request is sent, and only a document you wrote in WeldSign.

---

## Add recipients

1. Under **Recipients**, click **Add recipient**.
2. Search your contacts and teammates, or choose **New recipient** to type a name and email address. A new recipient is linked to the WeldCRM contact with that email address, or added as a new contact when your role allows it.
3. Set how this person takes part:

| Setting | Choices |
| --- | --- |
| **Role** | **Needs to sign**, or **Receives a copy** of the signed PDF |
| **Language** | **English**, **Dutch**, **Spanish** or **French**, for their emails and signing page |
| **Identity check** | How they prove who they are before they open the document (see below) |

When you start from a WeldCRM record, WeldSign shows **Suggested from** and the record's name, with the people linked to it. Click a person to add them as a signer.

### Identity check

| Option | What the signer does |
| --- | --- |
| **Email link only** | Opens the link in their email |
| **Code sent by email** | Opens the link, then enters a code WeldSign emails them. The code expires after 10 minutes |
| **Access code you share** | Opens the link, then enters a code you set here and give them yourself, for example by phone. It must be at least 4 characters |

### Signing order

With two or more recipients, turn on **Set a signing order** to send the request to signers one after another. The next signer gets their email when the one before has signed. Change the order with **Move up** and **Move down** on a recipient.

Without a signing order, all signers get the email at once.

---

## Place fields

1. Under **Fields**, choose the signer the field is for. Each signer has their own colour, and you see how many fields they have.
2. Pick a field type.
3. Click on a page to place it. Press Esc to stop placing.
4. Drag a field to move it, or drag one of its corners to resize it. With the keyboard, the arrow keys move the selected field and **Shift** with an arrow key resizes it.

The fields are saved by themselves a moment after your last change. **Save** at the top saves them right away.

| Field | What the signer does |
| --- | --- |
| **Signature** | Signs: draws, types or uploads a signature |
| **Initials** | Adds their initials |
| **Date signed** | Nothing: filled in with the signing date |
| **Name** | Nothing: filled in with their name |
| **Email** | Nothing: filled in with their email address |
| **Text** | Types text |
| **Checkbox** | Ticks a box |

Click a placed field to change it under **Selected field**: who fills it in (**Filled in by**), whether it is **Required**, and for text and checkboxes a **Label** that the signer sees. New fields are required, except checkboxes. **Delete field** removes it.

Every signer needs at least one **Signature** field.

---

## Settings

| Setting | What it does |
| --- | --- |
| **Message to recipients** | A personal message in the email signers get |
| **Reminders** | Emails people who have not signed yet. See [Reminders](#reminders) |
| **Signed copy** | Where the signed PDF is saved. By default in **WeldSign** and then the year, in your WeldDrive, in a folder only you can see. Click **Change** to choose another WeldDrive folder you can add files to, or **Use default** to go back |

### Reminders

Choose from the menu next to **Reminders** when people who have not signed get a reminder email. The line below it shows the days.

| Choice | Reminders go out |
| --- | --- |
| **Standard** | After 3, 6 and 9 days. New requests start with this |
| **Every day** | Each day, for 5 days |
| **Every week** | After 7, 14 and 21 days |
| **Custom** | When you choose: set **First reminder after**, **Number of reminders** (up to 10) and **Time between reminders** |
| **Off** | Never |

The days count from the moment a person gets the request. Reminders stop when they sign, and when the request expires.

---

## Send the request

1. Click **Send** at the top. If something is missing, such as a signer without a signature field, **Send** stays greyed out: point at it to see what is missing.
2. Under **Signers can sign until**, check the deadline. It is 30 days from today unless you change it.
3. Click **Send request**.

{% figure src="/images/help/weldsign-send.png" alt="The Send this request? dialog with the Signers can sign until date and the Send request button" caption="Check the signing deadline, then click Send request." /%}

The first signers get an email with a personal link. After sending, the request can no longer be changed. To fix a mistake, void it and send a new one. See [Track requests](/weldsign/track-requests).

---

## Start from WeldDrive or WeldCRM

- **WeldDrive**: choose **Send for signature** in the menu of a PDF, in its preview or in its details. The PDF becomes the request's first document.
- **WeldCRM**: choose **Send for signature** in the menu of a company, person or opportunity. The request is named **Document for** and the record's name, and the people on the record are suggested as signers. When everyone has signed, a copy of the signed PDF is also saved on the record's files, with a note in its activity. For an opportunity, it is saved on the files of the opportunity's company.

---

## Next steps

- [What signers see](/weldsign/what-signers-see)
- [Track requests](/weldsign/track-requests)
- [Templates](/weldsign/templates)
