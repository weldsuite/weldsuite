/**
 * WeldSign signer portal (apps/web/sign-portal), in English.
 *
 * Everything a signer reads: opening the link, the code, the consent, the
 * document with its fields, declining and the result. The language is the
 * recipient's (the sender picks it), else the browser's, else English.
 *
 * Plain data, so the translation memory can translate it: a value goes in as
 * `{name}`, a count is a plural group (`{ one, other }`) whose every form keeps
 * `{count}`, and a sentence that changes when a value is missing is two keys
 * (`finish` and `finishNoProvider`). The other languages come from this file:
 * Dutch, Spanish and French are hand-kept next to it, the rest are written by
 * `pnpm i18n:translate write` into `apps/web/sign-portal/lib/locales/`.
 */
export const signPortal = {
  metaTitle: 'Sign a document',
  metaDescription: 'Review and sign the document that was sent to you.',
  home: {
    title: 'Sign a document',
    body: 'Open the link in the email you received to review and sign the document.',
  },
  poweredBy: 'Electronic signatures by WeldSign',
  language: 'Language',
  loading: 'Loading',

  opening: {
    title: 'Opening your document',
  },
  notFound: {
    title: 'This link does not work',
    body: 'The link is not valid or is no longer active. Ask the person who sent it to you for a new one.',
  },
  error: {
    title: 'Something went wrong',
    body: 'We could not load your document. Check your connection and try again.',
    retry: 'Try again',
    generic: 'Something went wrong. Please try again.',
    network: 'We could not reach the server. Check your connection and try again.',
  },

  code: {
    emailTitle: 'Enter your code',
    /** `{hint}` is the masked email address the code went to. */
    emailBody: 'We sent a code to {hint}. Enter it to open the document.',
    emailBodyNoHint: 'We sent a code to your email address. Enter it to open the document.',
    accessTitle: 'Enter the access code',
    accessBody: 'The sender shared an access code with you. Enter it to open the document.',
    label: 'Code',
    submit: 'Continue',
    verifying: 'Checking',
    resend: 'Send a new code',
    resent: 'We sent you a new code.',
    wrongCode: 'That code is not correct.',
    wrongCodeAttemptsLeft: {
      one: 'That code is not correct. You have {count} attempt left.',
      other: 'That code is not correct. You have {count} attempts left.',
    },
    locked: 'Too many wrong attempts. Ask the sender to send you a new link.',
    tooManyResends: 'You asked for a code a moment ago. Wait a minute and try again.',
  },

  closed: {
    expired: {
      title: 'This request has expired',
      body: 'The time to sign this document has passed. Ask the sender to send it again.',
    },
    voided: {
      title: 'This request was cancelled',
      body: 'The sender cancelled this request, so the document can no longer be signed.',
    },
    declined: {
      title: 'This request was declined',
      body: 'A signer declined to sign, so the document can no longer be signed.',
    },
    youDeclined: {
      title: 'You declined to sign',
      body: 'We told the sender. You can close this page.',
    },
  },

  consent: {
    title: 'Before you sign',
    /** `{sender}` is the sender's name, `{title}` the document's. */
    intro: '{sender} asked you to review and sign "{title}".',
    introNoSender: 'You were asked to review and sign "{title}".',
    disclosureTitle: 'Electronic records and signatures',
    disclosure: [
      'By selecting "I agree" you agree to review and sign this document electronically.',
      'Your electronic signature is as binding as a handwritten signature.',
      'You can download a copy of the signed document once everyone has signed.',
      'You can ask the sender for a paper copy at any time.',
      'You do not have to agree. You can decline to sign instead.',
    ],
    agree: 'I agree',
    agreeing: 'Saving',
    decline: 'Decline to sign',
    review: 'Review the document',
  },

  /** Advanced and qualified electronic signatures (eIDAS): the signer proves who they are with a trust service provider. */
  eidas: {
    levelTitle: {
      aes: 'Advanced electronic signature',
      qes: 'Qualified electronic signature',
    },
    levelBody: {
      aes: 'This document needs an advanced electronic signature. It is linked to you alone and shows if the document changes afterwards.',
      qes: 'This document needs a qualified electronic signature. In the EU it has the same legal force as a handwritten signature.',
    },
    /** `{provider}` is the trust service provider's name. */
    confirmWith:
      'You will confirm who you are with {provider}. Keep your passport or ID card at hand: you may need to scan it with your phone.',
    confirmWithoutProvider:
      'You will confirm who you are with a trust service provider. Keep your passport or ID card at hand: you may need to scan it with your phone.',
    finish: 'Continue to {provider}',
    finishNoProvider: 'Continue to identity check',
    finishing: 'Opening',
    unavailable: 'Signing with a certificate is not available right now. Try again later, or ask the sender.',
    returnedFailed: 'Signing with {provider} did not work. You can try again or decline to sign.',
    returnedFailedNoProvider: 'Signing did not work. You can try again or decline to sign.',
    returnedCancelled: 'You stopped before signing. You can try again or decline to sign.',
    signedWith: {
      aes: 'Signed with an advanced electronic signature',
      qes: 'Signed with a qualified electronic signature',
    },
    evidence: 'Download evidence report',
  },

  sign: {
    from: 'From {sender}',
    page: 'Page {page} of {total}',
    pdfLoading: 'Loading document',
    pdfFailed: 'We could not show this document.',
    pdfRetry: 'Try again',
    fieldsLeft: {
      one: '{count} required field left',
      other: '{count} required fields left',
    },
    allDone: 'All required fields are filled in',
    next: 'Next field',
    start: 'Start',
    finish: 'Finish',
    finishing: 'Finishing',
    menu: 'More options',
    decline: 'Decline to sign',
    finishFailed: 'We could not finish signing. Check your fields and try again.',
    finishPending: 'Your signature is saved, but we could not complete the request yet. Select Finish again in a moment.',
    sessionExpired: 'Your session expired. Open the link again if this keeps happening.',
    signHere: 'Sign here',
    initialHere: 'Initial',
    signatureField: 'Signature field',
    initialsField: 'Initials field',
    changeSignature: 'Change signature',
    changeInitials: 'Change initials',
    textField: 'Text field',
    checkboxField: 'Checkbox',
    autoField: 'Filled in automatically',
    required: 'required',
  },

  adopt: {
    signatureTitle: 'Adopt your signature',
    initialsTitle: 'Adopt your initials',
    description: 'This is used for every field of this kind in the document.',
    tabDraw: 'Draw',
    tabType: 'Type',
    tabUpload: 'Upload',
    drawLabel: 'Draw here with your finger or mouse',
    drawArea: 'Drawing area',
    clear: 'Clear',
    typeLabel: 'Your name',
    typeLabelInitials: 'Your initials',
    typePreview: 'Preview',
    uploadChoose: 'Choose an image',
    uploadReplace: 'Choose another image',
    uploadHint: 'Use a photo or scan of your signature on white paper. PNG or JPG.',
    uploadInvalid: 'That file is not an image we can read.',
    uploadTooBig: 'That image is too large. Choose one under 8 MB.',
    empty: 'Add your signature first.',
    emptyInitials: 'Add your initials first.',
    tooLarge: 'That signature is too detailed. Clear it and try a simpler one.',
    confirm: 'Adopt and use',
    cancel: 'Cancel',
    close: 'Close',
  },

  decline: {
    title: 'Decline to sign',
    body: 'The sender will be told that you declined and why. This cannot be undone.',
    reasonLabel: 'Reason',
    reasonPlaceholder: 'Tell the sender why you are not signing',
    reasonRequired: 'Enter a reason.',
    submit: 'Decline',
    submitting: 'Declining',
    cancel: 'Go back',
    failed: 'We could not send your answer. Please try again.',
  },

  result: {
    signedTitle: 'You have signed',
    signedBody: 'Thank you. We will email you the signed document when everyone has signed.',
    notYetTitle: 'It is not your turn yet',
    notYetBody: 'Other people have to sign first. We will email you when it is your turn.',
    completedTitle: 'Everyone has signed',
    completedBody: 'The document is complete. Download your signed copy below.',
    download: 'Download signed PDF',
    sentBy: 'Sent by {sender}',
  },
};
