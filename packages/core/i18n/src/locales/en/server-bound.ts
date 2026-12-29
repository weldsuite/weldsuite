/** WeldBound text the server writes. Exported by `pnpm rust:i18n`. */
export const serverStrings = {
  /**
   * The double opt-in mail, sent from the workspace's sender in the language
   * of its WeldBound settings. `{sender}` is the sender's name or address.
   */
  confirmEmail: {
    subject: 'Please confirm your subscription',
    intro: 'Please confirm that you want to receive emails from {sender}.',
    topics: 'You are signing up for:',
    button: 'Confirm subscription',
    ignore: 'If you did not ask for this, ignore this message. You will not be subscribed.',
    expires: 'This link works for 7 days.',
  },
  /**
   * What the checks before a campaign is scheduled say about a failing check
   * (`bound-domain` `checks.rs`, `merge.rs`), in the language of the request.
   * A merge problem is wrapped in `mergeSubject`, `mergePreheader` or `mergeBody`;
   * `{kind}` and `{detail}` are the template engine's, renderer's and document
   * validator's own wording and stay English.
   */
  checks: {
    topicMissing: 'Choose the topic this campaign is about',
    topicGone: 'The topic no longer exists',
    topicArchived: 'The topic is archived: choose another',
    audienceNoTopic: 'Choose a topic to see who it goes to',
    audienceEmpty: 'Nobody would receive this campaign',
    subjectMissing: 'Write a subject line',
    senderMissing: 'Set the sender address in the campaign or in the settings',
    senderInvalid: 'The sender address is not a valid email address',
    domainMissing: "The sender's domain is not set up: add and verify it in the sending settings",
    domainUnverified: "The sender's domain is not verified yet: publish its DNS records",
    domainNoDkim: "The sender's domain has no DKIM record yet",
    domainNotEnabled:
      "The sender's domain is not enabled for campaigns: enable it in the sending settings",
    dmarcMissing:
      "The sender's domain needs a DMARC record: Gmail and Yahoo require one for bulk mail",
    addressMissing: 'Add your postal address in the settings: every campaign shows it in the footer',
    contentMissing: 'The campaign has no content yet',
    contentNotDocument: 'The content is not a valid document',
    contentInvalid: 'The content is not valid: {detail}',
    contentRender: 'The content cannot be rendered: {detail}',
    contentPlaceholder: 'The message still has a placeholder image: replace it with your own',
    mergeNoContent: 'There is no content to check',
    sizeNoContent: 'There is no content to measure',
    sizeTooBig: 'The message is {size} KB; Gmail cuts messages off above 102 KB',
    poolNotSetUp: 'Sending is not set up on this installation',
    poolOff: 'Sending is switched off for now',
    linkDomainMissing: 'The link domain is not set up on this installation',
    policySuspended: 'Sending is suspended for this workspace: contact support',
    policyPaused: 'Sending is paused for this workspace: contact support',
    policyRestricted:
      'Sending is limited to {limit} recipients while the workspace is under review',
    quotaLow: "This month's allowance has {left} emails left, fewer than the audience",
    quotaUsedUp: "This month's allowance is used up",
    creditsLow:
      "This month's allowance and your credits cover {left} more emails, fewer than the audience: top up to send",
    mergeSubject: 'Subject: {problem}',
    mergePreheader: 'Preheader: {problem}',
    mergeBody: 'Content: {problem}',
    mergeEmpty: 'Empty merge tag: {{ }}',
    mergeOnlyTags: "Only {{ merge tags }} are supported; remove the '{%' or '{#' in the text",
    mergeNotClosed: "A merge tag is not closed: every '{{' needs a matching '}}'",
    mergeTemplate: 'Invalid template: {kind}',
    mergeInvalidTag: 'Invalid merge tag {tag}: {kind}',
    mergeUnsupportedTag:
      'Unsupported merge tag {tag}: use a variable such as contact.first_name, optionally with filters',
    mergeUnknownTag: 'Unknown merge tag {tag}',
    mergeUnsupportedFilter: 'Unsupported filter in {tag}: {filter}',
    mergeUnknownFilter: "Unknown filter '{name}' in {tag}",
    mergeFilterArgs:
      'Unsupported filter argument in {tag}: only text, numbers and true/false are allowed',
    mergeRender: 'The message could not be personalised: {detail}',
  },
  /**
   * Why a campaign is paused (`bound_campaigns.pause_reason`, stored as a code
   * by `bound-domain` `policy.rs`; `reason_text` writes it out). `{rate}` is a
   * percentage without the sign.
   */
  pause: {
    manual: 'Paused by a team member',
    quota: "This month's sending allowance is used up",
    credits:
      "This month's allowance is used up and there are no credits left for more: top up, then resume",
    sender:
      "The sender's domain is no longer ready for campaigns: check it in the sending settings, then resume",
    autoHardBounce: 'Too many hard bounces: {rate}% of the emails bounced for good',
    autoComplaint: 'Too many complaints: {rate}% of the delivered emails were marked as spam',
  },
  /** Why a campaign failed (`failure:` codes of `policy.rs`). */
  failure: {
    noMessage: 'The campaign has no rendered message',
    noSender: 'The campaign has no sender address',
    personalize: 'The message could not be personalised: {detail}',
    audience: 'The audience could not be built: {detail}',
  },
};
