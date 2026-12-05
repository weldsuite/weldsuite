/**
 * Every text the widget shows, in the visitor's language (browser setting):
 * the first of the visitor's languages that has a dictionary below, English
 * otherwise. Adding a language is adding one dictionary to `dictionaries`.
 *
 * The widget keeps its own dictionaries rather than @weldsuite/i18n: it is
 * embedded on customers' sites, and the shared bundle would multiply its size.
 * Dutch uses the informal "je".
 */

import type { ExpectedReplyTime } from './api/types';

/** Text for a count: the `one` form or `other`, as the language's plural rules say. */
export interface PluralForms {
  one: string;
  other: string;
}

const en = {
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

type WidgetStrings = typeof en;

const nl: WidgetStrings = {
  rating: {
    prompt: 'Hoe hebben we het gedaan?',
    hint: 'Beoordeel dit gesprek',
    star: '{rating} van 5',
    labels: ['Heel slecht', 'Slecht', 'Oké', 'Goed', 'Geweldig'],
    commentPlaceholder: 'Vertel ons meer (optioneel)',
    submit: 'Versturen',
    thanks: 'Bedankt voor je feedback!',
    failed: 'Je beoordeling kon niet worden verstuurd. Probeer het opnieuw.',
    rated: 'Je hebt dit gesprek beoordeeld met {rating}/5',
  },
  away: {
    title: 'We zijn er nu niet',
    message: 'Laat een bericht achter, dan reageren we per e-mail.',
    backAt: 'Terug om {time}',
    backOn: 'Terug op {day} om {time}',
    emailTitle: 'Laat je e-mailadres achter zodat we kunnen reageren',
    emailHint: 'We zijn er nu niet, dus we antwoorden per e-mail.',
  },
  replyTime: {
    few_minutes: 'Reageert meestal binnen een paar minuten',
    hour: 'Reageert meestal binnen een uur',
    few_hours: 'Reageert meestal binnen een paar uur',
    day: 'Reageert meestal binnen een dag',
  },
  signIn: {
    title: 'Log in om met ons te chatten',
    message: 'Log in op {site} om met ons te chatten.',
    messageNoSite: 'Log in op deze website om met ons te chatten.',
    hint: 'Zodra je bent ingelogd, zie je hier je gesprekken.',
  },
  selfService: {
    suggestionsTitle: 'Deze artikelen kunnen helpen',
    openArticle: 'Artikel openen',
    showExcerpt: 'Samenvatting tonen',
    hideExcerpt: 'Samenvatting verbergen',
    dismiss: 'Sluiten',
  },
  thread: {
    you: 'Jij',
    justNow: 'Zojuist',
  },
  common: {
    close: 'Sluiten',
    back: 'Terug',
    support: 'Support',
    conversation: 'Gesprek',
  },
  launcher: {
    open: 'Helpwidget openen',
    close: 'Helpwidget sluiten',
    logoAlt: 'Help',
  },
  nav: {
    home: 'Home',
    messages: 'Berichten',
  },
  home: {
    greeting: 'Hoi {name} 👋',
    greetingNoName: 'Hoi daar 👋',
    recentMessage: 'Recent bericht',
    sendMessage: 'Stuur ons een bericht',
  },
  messages: {
    title: 'Berichten',
    empty: 'Geen berichten',
    emptyHint: 'Berichten van het team verschijnen hier',
    closed: 'Gesloten',
  },
  conversation: {
    notSent: 'Niet verstuurd · Tik om opnieuw te proberen',
    sending: 'Versturen…',
    closedEvent: 'Gesprek gesloten',
    reopenedEvent: 'Gesprek heropend',
    assignedEvent: 'Een teamlid neemt deel aan het gesprek',
    replySoon: 'Het team reageert zo snel mogelijk',
    typing: '{name} is aan het typen…',
    typingLabel: 'Aan het typen',
    closedNotice: 'Dit gesprek is gesloten. Stuur een bericht om het te heropenen.',
    askPlaceholder: 'Stel een vraag…',
    replyPlaceholder: 'Schrijf een antwoord…',
    messageLabel: 'Bericht',
    attach: 'Bestand bijvoegen',
    send: 'Versturen',
    removeFile: '{name} verwijderen',
  },
  attachments: {
    tooMany: { one: 'Je kunt maximaal {count} bestand bijvoegen', other: 'Je kunt maximaal {count} bestanden bijvoegen' },
    unsupportedType: 'Dit bestandstype wordt niet ondersteund',
    tooLarge: 'Bestand is te groot (max. {size} MB)',
    uploadFailed: 'Uploaden mislukt',
  },
  email: {
    notifiedAt: 'Je krijgt een melding op {email}',
    title: 'Ontvang een melding per e-mail',
    hint: 'We mailen je als we reageren, voor het geval je al weg bent.',
    placeholder: 'jij@voorbeeld.nl',
    save: 'Opslaan',
    invalid: 'Vul een geldig e-mailadres in.',
  },
  time: {
    now: 'nu',
    minutes: '{count} min',
    hours: '{count} u',
    days: '{count} d',
  },
  poweredBy: 'Mogelijk gemaakt door',
  errors: {
    title: 'Er ging iets mis',
    body: 'Er is een fout opgetreden in de widget.',
    retry: 'Opnieuw proberen',
    loadFailed: 'De chat kon niet worden geladen. Probeer het later opnieuw.',
  },
};

/** The widget's languages, one dictionary each. English stands in for every other language. */
const dictionaries = { en, nl } satisfies Record<string, WidgetStrings>;

export type WidgetLocale = keyof typeof dictionaries;

const DEFAULT_LOCALE: WidgetLocale = 'en';

const LOCALES = Object.keys(dictionaries) as WidgetLocale[];

function isWidgetLocale(value: string): value is WidgetLocale {
  return (LOCALES as string[]).includes(value);
}

/** The first of the visitor's languages the widget has a dictionary for (`nl-BE` counts as `nl`), else English. */
export function detectLocale(languages: readonly string[] = globalThis.navigator?.languages ?? []): WidgetLocale {
  for (const language of languages) {
    const primary = language.toLowerCase().split('-')[0] ?? '';
    if (isWidgetLocale(primary)) return primary;
  }
  return DEFAULT_LOCALE;
}

export const locale: WidgetLocale = detectLocale();
export const t: WidgetStrings = dictionaries[locale];

/**
 * The language to ask articles in: the browser's first language as a primary
 * tag (`de` for `de-AT`). Wider than the widget's own languages, since a team
 * may have written an article in any language.
 */
export function detectArticleLocale(languages: readonly string[] = globalThis.navigator?.languages ?? []): string {
  const primary = languages[0]?.toLowerCase().split('-')[0] ?? '';
  return /^[a-z]{2,3}$/.test(primary) ? primary : locale;
}

export const articleLocale: string = detectArticleLocale();

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match: string, key: string) => (key in values ? String(values[key]) : match));
}

const pluralRules = new Intl.PluralRules(locale);

/** The plural form for `count` in the widget's language, with `{count}` filled in. */
export function plural(forms: PluralForms, count: number): string {
  return fill(pluralRules.select(count) === 'one' ? forms.one : forms.other, { count });
}

const relativeTime = new Intl.RelativeTimeFormat(locale, { style: 'narrow', numeric: 'auto' });

/**
 * How long ago a message was sent: "Just now", then "2m ago", "3h ago",
 * "yesterday", "4d ago" (in Dutch "2 min. geleden", "gisteren", …), and from a
 * week on the date, "17 Nov".
 */
export function sentAgoText(iso: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return t.thread.justNow;
  if (minutes < 60) return relativeTime.format(-minutes, 'minute');
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relativeTime.format(-hours, 'hour');
  const days = Math.floor(hours / 24);
  if (days < 7) return relativeTime.format(-days, 'day');
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(new Date(iso));
}

/** "Back at 09:00" today, otherwise "Back Monday at 09:00", in the visitor's own timezone. */
export function backAtText(nextOpenAt: string, now: Date = new Date()): string {
  const at = new Date(nextOpenAt);
  const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at);
  if (at.toDateString() === now.toDateString()) return fill(t.away.backAt, { time });
  const day = new Intl.DateTimeFormat(locale, { weekday: 'long' }).format(at);
  return fill(t.away.backOn, { day, time });
}
