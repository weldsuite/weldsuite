/**
 * The booking portal (apps/web/booking-portal): WeldCalendar's public booking
 * page at book.<domain>, where someone without an account picks a time on a
 * workspace's booking page, and later cancels or moves the booking from the
 * link in their confirmation email.
 */
export const bookingPortal = {
  meta: {
    title: 'Book a time',
    /** The tab title of a booking page: `{name}`. */
    pageTitle: '{name} · Book a time',
  },
  home: {
    title: 'Book a time',
    description: 'Open the booking link you were given to pick a time. A booking link looks like {example}.',
  },
  loading: 'Loading…',
  info: {
    /** The booking page's length: `{minutes}`. */
    minutes: '{minutes} min',
    /** The booking page's length: `{hours}`. */
    hours: '{hours} h',
    /** The booking page's length: `{hours}` and `{minutes}`. */
    hoursMinutes: '{hours} h {minutes} min',
    durationLabel: 'Duration',
    locationLabel: 'Location',
    timezoneLabel: 'Time zone',
  },
  location: {
    weldmeet: 'WeldMeet video call',
    video: 'Video call',
    phone: 'Phone call',
    inPerson: 'In person',
    other: 'See the invitation',
  },
  calendar: {
    label: 'Choose a date',
    hint: 'Use the arrow keys to move between days, and Enter to choose one.',
    previousMonth: 'Previous month',
    nextMonth: 'Next month',
    /** A day that cannot be booked, for screen readers: `{date}`. */
    unavailable: '{date}, not available',
    /** Today, for screen readers: `{date}`. */
    today: '{date}, today',
    noTimesLeft: 'No times left',
  },
  timezone: {
    label: 'Time zone',
    /** The group of the zone the browser reports. */
    yours: 'Your time zone',
    hint: 'Times are shown in this time zone.',
  },
  slots: {
    /** Over the times of one day: `{date}`. */
    heading: 'Available times on {date}',
    pickDate: 'Select a date to see the available times.',
    none: 'No available times on this day. Pick another date.',
    loading: 'Loading the available times…',
    loadFailed: "Couldn't load the available times.",
    timeFormat: 'Time format',
    format12: '12h',
    format24: '24h',
    current: 'Current',
    /** A time that can be picked, for screen readers: `{time}`, `{date}`. */
    pickLabel: '{time} on {date}',
    /** Said when the times of a day have loaded: `{count}`, `{date}`. */
    announce: '{count} times available on {date}.',
  },
  details: {
    heading: 'Enter your details',
    selectedTime: 'Your meeting',
    change: 'Change time',
    nameLabel: 'Your name',
    emailLabel: 'Email address',
    emailHint: 'The confirmation is sent to this address.',
    selectPlaceholder: 'Select…',
    notesLabel: 'Additional notes',
    notesHint: 'Share anything that helps the host prepare.',
    guestsLabel: 'Guests',
    /** Under the guests field: `{max}`. */
    guestsHint: 'Add up to {max} guests by email address. They get an invitation too.',
    guestPlaceholder: 'guest@example.com',
    addGuest: 'Add guest',
    /** The button that removes a guest: `{email}`. */
    removeGuest: 'Remove {email}',
    guestsAdded: 'Guests added',
    required: 'required',
    back: 'Back',
    confirm: 'Schedule meeting',
    confirming: 'Scheduling…',
    errorLabel: 'Error',
    nameRequired: 'Enter your name.',
    nameTooLong: 'Your name can be at most 255 characters.',
    emailRequired: 'Enter your email address.',
    emailInvalid: 'Enter an email address like name@example.com.',
    emailTooLong: 'Your email address can be at most 255 characters.',
    answerRequired: 'Answer this question.',
    answerInvalid: 'Choose one of the options.',
    answerTooLong: 'Your answer can be at most 2000 characters.',
    notesTooLong: 'Your notes can be at most 2000 characters.',
    guestInvalid: "Enter the guest's email address like name@example.com.",
    guestDuplicate: 'That guest is already on the list.',
    /** When the list is full: `{max}`. */
    guestsTooMany: 'You can add at most {max} guests.',
  },
  confirmed: {
    badge: 'Confirmed',
    title: 'This meeting is scheduled',
    rescheduledTitle: 'This meeting is rescheduled',
    /** The booking page's own message wins; this one is the default: `{email}`. */
    defaultMessage: "We've sent a calendar invitation with the details to {email}.",
    /** The default after a reschedule: `{email}`. */
    rescheduledMessage: "We've sent an updated calendar invitation to {email}.",
    /** `{host}` is the host's name. */
    emailFailed: "Your booking is confirmed, but we couldn't send the confirmation email. Keep the details below, or contact {host} if you need them again.",
    emailPartial: "Your booking is confirmed, but some invitation emails couldn't be delivered.",
    what: 'What',
    when: 'When',
    who: 'Who',
    where: 'Where',
    hostBadge: 'Host',
    guestBadge: 'Guest',
    joinMeeting: 'Join the meeting',
    manageNote: 'To change or cancel this booking later, use the link in your confirmation email.',
    changePrompt: 'Need to make a change?',
    reschedule: 'Reschedule',
    cancel: 'Cancel',
    or: 'or',
    addToCalendar: 'Add to calendar',
    googleCalendar: 'Google Calendar',
    downloadIcs: 'Download .ics file',
    /** Added to the calendar entry: `{host}`. */
    bookedWith: 'Booked with {host}',
    /** Added to the calendar entry: `{url}`. */
    joinLine: 'Join: {url}',
  },
  cancel: {
    confirmTitle: 'Cancel this meeting?',
    /** `{host}` is the host's name. */
    confirmBody: "This can't be undone. {host} will be told.",
    reasonLabel: 'Reason (optional)',
    reasonTooLong: 'Your reason can be at most 2000 characters.',
    yes: 'Yes, cancel the meeting',
    keep: 'Keep it',
    cancelling: 'Cancelling…',
    badge: 'Cancelled',
    title: 'This meeting is cancelled',
    /** `{host}` is the host's name. */
    body: "We've let {host} know.",
    emailFailed: "The meeting is cancelled, but we couldn't send the cancellation email.",
    bookAgain: 'Book another time',
  },
  reschedule: {
    pickNew: 'Pick a new time for your meeting',
    keepCurrent: 'Keep current time',
    confirmTitle: 'Move your meeting?',
    currentTime: 'Current time',
    newTime: 'New time',
    confirm: 'Confirm new time',
    rescheduling: 'Moving…',
    back: 'Choose another time',
  },
  started: {
    title: 'This meeting has already started',
    /** `{host}` is the host's name. */
    body: 'It can no longer be changed or cancelled online. Contact {host} if you need something.',
  },
  invalidLink: {
    title: "This link isn't valid",
    body: 'The link to change this booking is wrong or has been replaced. Use the link in your latest confirmation email.',
    bookNew: 'Book a new time',
  },
  errors: {
    title: "Something didn't work",
    notFoundTitle: 'Booking page not found',
    notFound: 'Check the link you were given. The booking page may have been removed.',
    validation: "Some details aren't valid. Check what you entered and try again.",
    slotTaken: 'That time was just taken. Pick another time.',
    rateLimited: 'Too many attempts. Wait a minute and try again.',
    unavailable: 'Booking is temporarily unavailable. Try again later.',
    invalidToken: "This link isn't valid. Use the link in your latest confirmation email.",
    bookingCancelled: 'This booking was already cancelled.',
    bookingStarted: 'This meeting has already started and can no longer be changed.',
    unreachable: "Couldn't reach the booking service. Check your connection and try again.",
    generic: 'Something went wrong. Try again.',
    retry: 'Try again',
  },
  notices: {
    rescheduled: 'Your meeting has been moved.',
    slotTakenRefreshed: 'That time was just taken. The available times are updated.',
  },
};
