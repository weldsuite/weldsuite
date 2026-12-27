/**
 * The meet portal (apps/web/meet-portal): WeldMeet's guest page at
 * meet.<domain>, where someone without an account joins a meeting from its
 * link. Its own text, and the meeting room's (`room`, `ui`, from this
 * language's WeldMeet, WeldChat and common modules; see `meetRoomText`).
 */
import { meetRoomText } from '../../meet-room';
import { common } from './common';
import { weldchat } from './weldchat';
import { weldmeet } from './weldmeet';

export const meetPortal = {
  meta: {
    title: 'Join a meeting',
    /** The tab title of a meeting's page: `{title}`. */
    meetingTitle: '{title} · Join meeting',
  },
  home: {
    title: 'Join a meeting',
    description: 'Paste the meeting link from your invitation to join.',
    linkLabel: 'Meeting link',
    linkHint: 'The link looks like {example}.',
    submit: 'Continue',
    invalid: "That isn't a meeting link. Paste the whole link from your invitation.",
  },
  loading: 'Loading the meeting…',
  landing: {
    defaultTitle: 'Meeting',
    inProgress: 'In progress',
    hostedBy: 'Hosted by {name}',
    /** The meeting's time: `{date}` and `{time}` (a range). */
    schedule: '{date} · {time}',
    invited: 'Invited',
    moreInvited: '+{count}',
    previewLabel: 'Your camera',
    cameraOff: 'Your camera is off',
    nameLabel: 'Your name',
    emailLabel: 'Your email',
    detailsHint: 'The host sees your name and email address.',
    nameRequired: 'Enter your name.',
    nameTooLong: 'Your name can be at most 255 characters.',
    emailRequired: 'Enter your email address.',
    emailInvalid: 'Enter an email address, like name@example.com.',
    emailTooLong: 'Your email address can be at most 255 characters.',
    /** Under the remembered details: `{name}`. */
    joiningAs: 'Joining as {name}',
    notYou: 'Not you?',
    join: 'Join meeting',
    joining: 'Joining…',
    memberPrompt: 'Member of this workspace?',
    signIn: 'Sign in',
  },
  waiting: {
    notStartedTitle: "The meeting hasn't started yet",
    notStarted: "You'll join automatically as soon as it starts.",
    hostTitle: 'Waiting for the host',
    host: "You'll join automatically once the host is in the meeting.",
    leave: 'Leave',
  },
  waitingRoom: {
    title: 'Waiting for the host to let you in',
    description: "Someone in the meeting will let you in soon. Keep this page open.",
  },
  connecting: 'Joining the meeting…',
  reconnecting: 'Connection lost. Reconnecting…',
  ended: {
    leftTitle: 'You left the meeting',
    hostEndedTitle: 'The meeting has ended',
    hostEnded: 'The host ended the meeting for everyone.',
    removedTitle: 'You were removed from the meeting',
    removed: 'The host removed you from this meeting.',
    rejectedTitle: "You weren't let in",
    rejected: "The host didn't let you into this meeting.",
    lostTitle: 'You lost the connection',
    lost: "Couldn't reconnect to the meeting.",
    rejoin: 'Rejoin',
  },
  errors: {
    title: "Can't join this meeting",
    notFoundTitle: 'Meeting not found',
    notFound: 'Check the link in your invitation. The meeting may have been deleted.',
    workspaceOnlyTitle: 'For workspace members only',
    workspaceOnly: 'Only members of this workspace can join this meeting. Sign in to join.',
    inviteOnly: 'Only people invited to this meeting can join. Ask the host to invite this email address.',
    locked: 'The host has locked this meeting. Ask them to unlock it.',
    nameNotAllowed: "This name can't be used in this meeting. Enter another name.",
    cancelledTitle: 'Meeting cancelled',
    cancelled: 'The organizer cancelled this meeting.',
    completedTitle: 'This meeting has ended',
    completed: 'Ask the organizer for a new link if you still need to meet.',
    rateLimited: 'Too many attempts. Wait a minute and try again.',
    unreachable: "Couldn't reach the meeting. Check your connection and try again.",
    media: "Couldn't connect to the meeting's audio and video. Try again.",
    generic: 'Something went wrong. Try again.',
    retry: 'Try again',
  },
  chat: {
    loadFailed: "Couldn't load the chat.",
    sendFailed: "Couldn't send your message. Try again.",
  },
  ...meetRoomText({ weldmeet, weldchat, common }),
};
