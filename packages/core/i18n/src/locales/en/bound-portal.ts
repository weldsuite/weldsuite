/**
 * WeldBound's recipient pages (apps/web/bound-portal), on the install's link domain: unsubscribe, the
 * email preferences and the double opt-in confirmation. The server picks the language (the page's
 * `locale` from the backend, else Accept-Language, else English) and sends that one dictionary with the
 * page. `{name}` placeholders are filled in the portal; every language keeps the same ones.
 */
export const boundPortal = {
  meta: {
    title: 'Email preferences',
    unsubscribeTitle: 'Unsubscribe · {workspace}',
    preferencesTitle: 'Email preferences · {workspace}',
    confirmTitle: 'Confirm your subscription',
  },

  notFound: {
    title: 'Page not found',
    body: 'There is nothing here. Open the link in the email you received.',
  },

  invalid: {
    title: 'This link no longer works',
    body: 'Open the link in a more recent email from the sender.',
  },

  error: {
    title: 'Something went wrong',
    body: 'We could not load this page. Check your connection and try again.',
    retry: 'Try again',
  },

  rateLimited: 'Too many attempts. Wait a minute and try again.',

  unsubscribe: {
    title: 'Unsubscribe',
    intro: 'You receive emails from {workspace} at {email}.',
    topicIntro: 'This email was sent to you as part of {topic}.',
    topicButton: 'Unsubscribe from {topic}',
    allButton: 'Unsubscribe from everything',
    reasonLegend: 'Why are you unsubscribing? (optional)',
    reasons: {
      tooMany: 'I get too many emails',
      notRelevant: 'The emails are not relevant to me',
      neverSignedUp: 'I never signed up for these emails',
      other: 'Another reason',
    },
    detailsLabel: 'Anything you want to add? (optional)',
    working: 'Unsubscribing…',
    failed: 'We could not unsubscribe you. Try again.',
    doneTopicTitle: 'You are unsubscribed from {topic}',
    doneTopicBody: '{workspace} will no longer send {topic} emails to {email}. An email that was already on its way may still arrive.',
    doneAllTitle: 'You are unsubscribed',
    doneAllBody: '{workspace} will no longer send marketing emails to {email}. An email that was already on its way may still arrive.',
    preferencesLink: 'Manage your email preferences',
  },

  preferences: {
    title: 'Email preferences',
    intro: 'Choose which emails {workspace} sends to {email}.',
    legend: 'Topics',
    empty: 'There are no topics to choose from.',
    save: 'Save preferences',
    saving: 'Saving…',
    saved: 'Your preferences are saved.',
    failed: 'We could not save your preferences. Try again.',
    unsubscribeAll: 'Unsubscribe from everything',
    unsubscribedAll: 'You are unsubscribed from everything. Switch a topic back on and save to receive it again.',
  },

  confirm: {
    working: 'Confirming your subscription…',
    noScript: 'Select the button to confirm your subscription.',
    submit: 'Confirm my subscription',
    confirmedTitle: 'Your subscription is confirmed',
    confirmedBody: 'Thank you. You will receive emails from {workspace} at this address.',
    confirmedGeneric: 'Thank you. You will receive the emails you signed up for.',
    topicsLabel: 'You are subscribed to:',
    expiredTitle: 'This link has expired',
    expiredBody: 'Confirmation links work for 7 days. Sign up again to receive a new one.',
    invalidTitle: 'This link does not work',
    invalidBody: 'This confirmation link is not valid. Make sure you opened the whole link from the email.',
    failed: 'We could not confirm your subscription. Try again.',
  },
};
