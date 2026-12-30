/**
 * Support video: "How to use threads and polls" (WeldChat).
 * Embedded in src/content/weldchat/messages-and-threads.md.
 *
 * As in weldchat-channels-and-messages.mjs there is no realtime connection:
 * what is sent comes back in the POST response and in later lists.
 */
import { mockApi } from '../mock-api.mjs'
import { list, minutesAgo } from '../screenshots/shot.mjs'
import { CHANNELS } from './weldchat-channels-and-messages.mjs'

const CHANNEL = 'ch_general'
const REPLY = 'Looks good! I added the kickoff date to page 2.'
const POLL = { question: 'Where shall we have lunch on Friday?', options: ['Harbour Kitchen', 'Trattoria Roma'] }

const PEOPLE = {
  alex: 'Alex Morgan',
  priya: 'Priya Shah',
  daniel: 'Daniel Okafor',
  mia: 'Mia Chen',
  tom: 'Tom Jansen',
}

const members = Object.entries(PEOPLE).map(([key, name]) => ({
  id: `mem_${key}`,
  userId: `user_${key}`,
  name,
  email: `${key}@example.com`,
  picture: null,
  role: key === 'alex' ? 'owner' : 'member',
  status: 'active',
  memberType: 'user',
  workspaceMemberType: 'internal',
}))

function message(id, who, content, minutes, extra = {}) {
  return {
    id: `msg_${id}`,
    channelId: CHANNEL,
    content,
    htmlContent: null,
    type: 'message',
    authorId: `user_${who}`,
    authorName: PEOPLE[who],
    authorAvatar: null,
    authorType: 'user',
    reactions: {},
    attachments: [],
    mentions: [],
    parentId: null,
    threadReplyCount: 0,
    isEdited: false,
    isPinned: false,
    createdAt: minutesAgo(minutes),
    updatedAt: minutesAgo(minutes),
    ...extra,
  }
}

const seedMessages = () => [
  message('proposal', 'priya', 'Morning everyone! The Northfield proposal was signed off yesterday.', 182, {
    reactions: { '🎉': ['user_daniel', 'user_mia', 'user_tom'] },
  }),
  message('invite', 'alex', 'Kickoff with Northfield is on Tuesday at 10:00, I will send the invite.', 96),
  message('photos', 'mia', 'Workshop photos are in WeldDrive if anyone needs them.', 41),
  message('plan', 'daniel', 'The first draft of the project plan is ready. Comments welcome!', 9),
]

const DMS = [
  ['dm_priya', 'priya', 20, 'Can you send me the Northfield slides before the call?'],
  ['dm_daniel', 'daniel', 150, 'Thanks, the timeline looks good to me.'],
].map(([id, key, minutes, lastMessagePreview]) => ({
  id,
  type: 'dm',
  name: null,
  isArchived: false,
  isMuted: false,
  memberCount: 2,
  createdAt: '2026-01-15T12:00:00.000Z',
  lastMessageAt: minutesAgo(minutes),
  lastReadAt: minutesAgo(minutes),
  lastMessagePreview,
  unreadMentionCount: 0,
  otherMembers: members.filter((m) => m.userId === `user_${key}`),
}))

function mockRoutes(page, env) {
  // Oldest first; the API answers newest first.
  const messages = seedMessages()
  const replies = []

  return mockApi(page, new URL(env.platformBase).origin, [
    [
      'GET /api/channels',
      () => {
        const newest = messages.at(-1)
        return list(
          CHANNELS.map((channel) =>
            channel.id === CHANNEL
              ? { ...channel, lastMessageAt: newest.createdAt, lastReadAt: newest.createdAt, lastMessagePreview: newest.content }
              : channel,
          ),
        )
      },
    ],
    [/^GET \/api\/channels\/[^/]+$/, () => ({ data: CHANNELS.find((c) => c.id === CHANNEL) })],
    [/^GET \/api\/channels\/[^/]+\/messages$/, () => ({ data: { messages: [...messages].reverse(), hasMore: false } })],
    [
      /^POST \/api\/channels\/[^/]+\/messages$/,
      ({ json }) => {
        const sent = message(`sent_${messages.length + replies.length}`, 'alex', json.content, 0, {
          parentId: json.parentId ?? null,
          ...(json.poll && {
            metadata: {
              poll: {
                multiple: json.poll.multiple === true,
                options: json.poll.options.map(({ text }, n) => ({ id: String(n + 1), text, votes: [] })),
              },
            },
          }),
        })
        if (json.parentId) {
          replies.push(sent)
          Object.assign(messages.find((m) => m.id === json.parentId), {
            threadReplyCount: replies.length,
            threadLastReplyAt: sent.createdAt,
          })
        } else {
          messages.push(sent)
        }
        return { data: sent }
      },
    ],
    [/^POST \/api\/channels\/[^/]+\/read$/, () => ({ data: { lastReadAt: minutesAgo(0) } })],
    [/^GET \/api\/channels\/[^/]+\/members$/, () => ({ data: members })],
    ['GET /api/chat-messages', () => list([...replies].reverse())],
    ['GET /api/chat-messages/pinned', () => ({ data: [] })],
    [/^GET \/api\/chat-messages\/[^/]+$/, ({ url }) => ({ data: messages.find((m) => url.pathname.endsWith(`/${m.id}`)) })],
    ['GET /api/chat-dm', () => list(DMS)],
    ['GET /api/team-members', () => list(members)],
  ])
}

async function run(d, page) {
  d.keepVisible(page.getByTestId('chat-composer').first(), page.getByRole('button', { name: 'Create poll' }).first())
  const row = page.getByTestId('chat-message').filter({ hasText: 'The first draft of the project plan is ready' }).first()

  await d.caption('Point at a message and click **Reply in thread**')
  await d.moveTo(row)
  await d.click(row.getByRole('button', { name: 'Reply in thread' }))

  await d.caption('Write your reply and press **Enter**')
  await d.click(page.getByTestId('chat-composer').last())
  await d.write(REPLY)
  await page.keyboard.press('Enter')
  await page.getByTestId('chat-message').filter({ hasText: REPLY }).waitFor({ state: 'visible' })

  await d.caption('Only the thread shows the reply, so the channel stays tidy')
  await d.click(page.getByRole('button', { name: 'Close thread' }))
  await d.moveTo(row.getByText('1 reply'))

  await d.caption('To ask the team something, click **Create poll**')
  await d.click(page.getByRole('button', { name: 'Create poll' }))

  const dialog = page.getByRole('dialog', { name: 'Create poll' })
  await d.caption('Write your **Question** and the **Options**')
  await d.type(dialog.getByLabel('Question'), POLL.question)
  for (const [n, option] of POLL.options.entries()) await d.type(dialog.getByLabel(`Option ${n + 1}`, { exact: true }), option)

  await d.caption('Click **Post poll**')
  await d.click(dialog.getByRole('button', { name: 'Post poll' }))
  const poll = page.getByTestId('chat-poll')
  await poll.waitFor({ state: 'visible' })

  await d.caption('Your team can now vote with one click', { leadMs: 200 })
  await d.moveTo(poll.getByTestId('chat-poll-option').first())
}

export default {
  name: 'weldchat-messages-and-threads',
  app: 'weldchat',
  url: (env) => `${env.platformBase}/preview/weldchat/${CHANNEL}`,
  readySelector: 'text=The first draft of the project plan is ready',
  intro: { title: 'How to use threads and polls', subtitle: 'Reply under a message and let your team vote' },
  outro: { title: "That's it", subtitle: 'More guides at help.weldsuite.eu' },
  mockRoutes,
  run,
}
