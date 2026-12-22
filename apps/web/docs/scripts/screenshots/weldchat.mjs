// WeldChat: a busy #general channel (weldchat/index.md) and the Create a
// channel dialog (weldchat/channels-and-messages.md), plus a poll
// (weldchat/messages-and-threads.md). The fixtures come from the
// support video (`../videos/weldchat-channels-and-messages.mjs`); `extend` adds
// a longer conversation and the workspace's members.
import chatVideo, { CHANNELS } from '../videos/weldchat-channels-and-messages.mjs'
import { minutesAgo, moduleShot } from './shot.mjs'

/** Answers `handlers` first and hands every other call on to `base` (a video's `mockRoutes`). */
const extend = (base, handlers) => async (page, env) => {
  await base(page, env)
  const platformOrigin = new URL(env.platformBase).origin
  await page.route(
    (url) => url.pathname.startsWith('/api/') && url.origin !== platformOrigin,
    async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const signature = `${request.method()} ${url.pathname}`
      const match = handlers.find(([m]) => (typeof m === 'string' ? m === signature : m.test(signature)))
      if (!match) return route.fallback()
      const body = await match[1]({ url })
      await route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
    },
  )
}

const PEOPLE = {
  alex: ['Alex Morgan', 'alex@acme.example', 'OWNER'],
  priya: ['Priya Shah', 'priya@acme.example', 'ADMIN'],
  daniel: ['Daniel Okafor', 'daniel@acme.example', 'MEMBER'],
  mia: ['Mia Chen', 'mia.chen@acme.example', 'MEMBER'],
  noor: ['Noor Haddad', 'noor@acme.example', 'MEMBER'],
  tom: ['Tom Jansen', 'tom@acme.example', 'MEMBER'],
}

const members = Object.entries(PEOPLE).map(([key, [name, email, role]]) => ({
  id: `mem_${key}`,
  userId: `user_${key}`,
  name,
  email,
  picture: null,
  role,
  status: 'active',
  memberType: 'user',
}))

function message(n, who, content, minutes, extra = {}) {
  const [name] = PEOPLE[who]
  return {
    id: `msg_gen_${n}`,
    channelId: 'ch_general',
    content,
    htmlContent: null,
    type: 'message',
    authorId: `user_${who}`,
    authorName: name,
    authorAvatar: null,
    authorType: 'user',
    reactions: {},
    attachments: [],
    mentions: [],
    threadReplyCount: 0,
    isEdited: false,
    isPinned: false,
    createdAt: minutesAgo(minutes),
    updatedAt: minutesAgo(minutes),
    ...extra,
  }
}

// Oldest first; the API returns newest first.
const general = [
  message(20, 'mia', 'New homepage mockups are in #design-team. Feedback by Thursday, please!', 60 * 27),
  message(21, 'tom', 'The coffee machine on the second floor is fixed again.', 60 * 26, { reactions: { '☕': ['user_noor', 'user_priya', 'user_mia'] } }),
  message(22, 'priya', 'Quick heads-up: I am at the Northfield office all day tomorrow, ping me here if anything is urgent.', 60 * 25),

  message(1, 'priya', 'Morning everyone! The Northfield proposal was signed off yesterday.', 182, {
    reactions: { '🎉': ['user_daniel', 'user_mia', 'user_tom', 'user_alex'] },
  }),
  message(2, 'daniel', 'Great news. I will start preparing the project plan this afternoon.', 175),
  message(3, 'tom', 'Reminder: the office is closed on Friday for the move. Pack your desk by Thursday evening.', 120, {
    threadReplyCount: 3,
    threadLastReplyAt: minutesAgo(64),
  }),
  message(4, 'noor', 'Support queue is quiet today, so I can help with packing tomorrow morning.', 96),
  message(5, 'alex', 'Thanks Noor! Kickoff with Northfield is on Tuesday at 10:00, I will send the invite.', 58, {
    reactions: { '👍': ['user_priya', 'user_daniel'] },
  }),
  message(6, 'mia', 'Workshop photos are in WeldDrive under Marketing / Workshop March if anyone needs them.', 21),
  message(7, 'daniel', 'First draft of the project plan is ready. Comments welcome before Monday.', 9),
]

// #general's row in the conversation list shows its newest message.
const newest = general[general.length - 1]
const channels = CHANNELS.map((ch) =>
  ch.id === 'ch_general'
    ? { ...ch, lastMessageAt: newest.createdAt, lastReadAt: newest.createdAt, lastMessagePreview: newest.content }
    : ch,
)

const fuller = extend(chatVideo.mockRoutes, [
  ['GET /api/channels', () => ({ data: channels, pagination: { totalCount: channels.length, hasMore: false, cursor: null } })],
  ['GET /api/channels/ch_general/messages', () => ({ data: { messages: [...general].reverse(), hasMore: false } })],
  ['GET /api/team-members', () => ({ data: members, pagination: { totalCount: members.length, hasMore: false, cursor: null } })],
])

const poll = message(8, 'priya', 'Where do we have the kickoff dinner?', 4, {
  metadata: {
    poll: {
      multiple: false,
      options: [
        { id: '1', text: 'Harbour Kitchen', description: 'Ten minutes on foot', votes: ['user_daniel', 'user_mia', 'user_tom'] },
        { id: '2', text: 'Trattoria Roma', votes: ['user_noor'] },
        { id: '3', text: 'Something at the office', votes: [] },
      ],
    },
  },
})

const withPoll = extend(fuller, [
  ['GET /api/channels/ch_general/messages', () => ({ data: { messages: [poll, ...[...general].reverse()], hasMore: false } })],
])

export default [
  moduleShot('weldchat-channel.png', '/weldchat/ch_general', 'text=First draft of the project plan is ready', {
    selector: '[data-video-frame]',
    mockRoutes: fuller,
    steps: async (page) => {
      // Park the mouse in the empty sidebar, away from the messages' hover toolbar.
      await page.mouse.move(160, 700)
    },
  }),
  moduleShot('weldchat-create-channel.png', '/weldchat/ch_general', 'text=First draft of the project plan is ready', {
    selector: '[data-video-frame]',
    mockRoutes: fuller,
    steps: async (page) => {
      await page.getByRole('navigation', { name: 'Conversations' }).getByRole('button', { name: 'New', exact: true }).click()
      await page.getByRole('menuitem', { name: 'New channel' }).click()
      await page.getByLabel('Channel name').fill('marketing')
      await page.getByLabel('Make private').click()
      await page.getByPlaceholder('Search members...').click()
      const dialog = page.getByRole('dialog')
      for (const name of ['Mia Chen', 'Priya Shah']) {
        await dialog.locator('button', { hasText: name }).last().click()
      }
      // Close the member list so the chosen members show as chips.
      await dialog.getByText('Create a channel').click()
    },
  }),
  moduleShot('weldchat-poll.png', '/weldchat/ch_general', 'text=Where do we have the kickoff dinner?', {
    selector: '[data-video-frame]',
    mockRoutes: withPoll,
    steps: async (page) => {
      await page.getByTestId('chat-poll').scrollIntoViewIfNeeded()
      await page.mouse.move(160, 700)
    },
  }),
]
