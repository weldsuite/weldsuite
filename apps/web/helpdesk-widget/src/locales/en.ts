/**
 * The widget's English: the source of every language. Dutch, Spanish and French
 * are hand-kept next to it (nl.ts, es.ts, fr.ts); the other languages are
 * <locale>.json, written by `pnpm i18n:translate write` from the translation
 * memory (packages/core/i18n), never edited by hand.
 */
import type { ExpectedReplyTime } from '../lib/api/types';

/** Text for a count: a form per plural category the language has (`one`, `few`, ...), `other` always. */
export interface PluralForms {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

export const en = {
  rating: {
    prompt: 'How did we do?',
    hint: 'Rate this conversation',
    star: '{rating} out of 5',
    labels: ['Terrible', 'Bad', 'OK', 'Good', 'Amazing'],
    commentPlaceholder: 'Tell us more (optional)',
    submit: 'Send',
    thanks: 'Thanks for your feedback!',
    failed: "Couldn't send your rating. Please try again.",
    rated: 'You rated this conversation {rating}/5',
  },
  away: {
    title: "We're away right now",
    message: "Leave a message and we'll get back to you by email.",
    backAt: 'Back at {time}',
    backOn: 'Back {day} at {time}',
    emailTitle: 'Leave your email so we can reply',
    emailHint: "We're away right now, so we'll answer by email.",
  },
  replyTime: {
    few_minutes: 'Usually replies in a few minutes',
    hour: 'Usually replies within an hour',
    few_hours: 'Usually replies in a few hours',
    day: 'Usually replies within a day',
  } satisfies Record<ExpectedReplyTime, string>,
  signIn: {
    title: 'Sign in to chat with us',
    message: 'Sign in on {site} to chat with us.',
    messageNoSite: 'Sign in on this website to chat with us.',
    hint: 'Once you are signed in, your conversations show up here.',
  },
  selfService: {
    suggestionsTitle: 'These articles might help',
    openArticle: 'Open article',
    showExcerpt: 'Show summary',
    hideExcerpt: 'Hide summary',
    dismiss: 'Dismiss',
  },
  thread: {
    /** Who sent the newest message, when it's the visitor: "You · 2m ago". */
    you: 'You',
    justNow: 'Just now',
  },
  common: {
    close: 'Close',
    back: 'Back',
    /** Who wrote a team message that carries no name. */
    support: 'Support',
    /** A conversation without a title or a last message. */
    conversation: 'Conversation',
  },
  launcher: {
    open: 'Open help widget',
    close: 'Close help widget',
    logoAlt: 'Help',
  },
  nav: {
    home: 'Home',
    messages: 'Messages',
  },
  home: {
    greeting: 'Hi {name} 👋',
    greetingNoName: 'Hi there 👋',
    recentMessage: 'Recent message',
    sendMessage: 'Send us a message',
  },
  messages: {
    title: 'Messages',
    empty: 'No messages',
    emptyHint: 'Messages from the team will be shown here',
    closed: 'Closed',
  },
  conversation: {
    notSent: 'Not sent · Tap to retry',
    sending: 'Sending…',
    closedEvent: 'Conversation closed',
    reopenedEvent: 'Conversation reopened',
    assignedEvent: 'A teammate joined the conversation',
    replySoon: 'The team will reply as soon as they can',
    typing: '{name} is typing…',
    typingLabel: 'Typing',
    closedNotice: 'This conversation was closed. Send a message to reopen it.',
    askPlaceholder: 'Ask a question…',
    replyPlaceholder: 'Write a reply…',
    messageLabel: 'Message',
    attach: 'Attach a file',
    send: 'Send',
    removeFile: 'Remove {name}',
  },
  attachments: {
    tooMany: { one: 'You can attach up to {count} file', other: 'You can attach up to {count} files' } as PluralForms,
    unsupportedType: 'This file type is not supported',
    tooLarge: 'File is too large (max {size} MB)',
    uploadFailed: 'Upload failed',
  },
  email: {
    /** `{email}` is shown in bold. */
    notifiedAt: "You'll be notified at {email}",
    title: 'Get notified by email',
    hint: "We'll email you when we reply, in case you've left.",
    placeholder: 'you@example.com',
    save: 'Save',
    invalid: 'Please enter a valid email address.',
  },
  /** How long ago, in the conversation lists: "now", "5m", "3h", "2d". */
  time: {
    now: 'now',
    minutes: '{count}m',
    hours: '{count}h',
    days: '{count}d',
  },
  poweredBy: 'Powered by',
  errors: {
    title: 'Something went wrong',
    body: 'The widget encountered an error.',
    retry: 'Try again',
    /** The widget could not load its settings (or was embedded without a widget id). */
    loadFailed: 'The chat could not be loaded. Try again later.',
  },
};

export type WidgetStrings = typeof en;
