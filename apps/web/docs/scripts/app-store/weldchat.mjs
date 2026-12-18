// WeldChat's App Store images: Velvoort's #cargo-c3-launch channel, one of
// its threads, #customer-care and a direct message. Data from `./company.mjs`.
//
// No realtime connection is needed: the channel's messages come from the
// fixtures. The colour board Chloé shares is a drawing served from a made-up
// host (`FILES`), so the image loads without a storage backend.
import { TEAM, member } from './company.mjs'
import { appShot, hoursAgo, list, minutesAgo, velvoort } from './shot.mjs'

const FILES = 'https://files.preview.invalid'

/** A team member as a channel member (`/channels/:id/members`). */
const chatMember = (m, role = 'member') => ({
  id: `mem_${m.id}`,
  userId: m.id,
  name: m.name,
  email: m.email,
  picture: null,
  role,
  memberType: 'user',
  workspaceMemberType: 'internal',
})
const MEMBERS = TEAM.map((m, i) => chatMember(m, i === 0 ? 'owner' : 'member'))

const channel = (id, name, description, topic, memberCount, extra = {}) => ({
  id,
  name,
  type: 'public',
  description,
  topic,
  memberCount,
  isArchived: false,
  isMuted: false,
  isPrivate: false,
  voiceCallsEnabled: true,
  videoCallsEnabled: true,
  createdBy: 'usr_sanne',
  createdAt: '2025-03-03T09:00:00.000Z',
  sectionId: null,
  icon: null,
  unreadMentionCount: 0,
  ...extra,
})

let messageCount = 0
/** A message by a team member, `minutes` ago. */
function message(channelId, who, content, minutes, extra = {}) {
  const m = member(who)
  messageCount += 1
  return {
    id: `msg_${String(messageCount).padStart(3, '0')}`,
    channelId,
    content,
    htmlContent: null,
    type: 'message',
    authorId: m.id,
    authorName: m.name,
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

const reacted = (...ids) => ids

// ── #cargo-c3-launch ────────────────────────────────────────────────────────

const C3 = 'ch_c3'
const FRAME_SIGNOFF = 'msg_frame'

const colourBoard = {
  id: 'att_colours',
  fileName: 'C3 frame colours, sage and sand.svg',
  fileSize: 48_200,
  mimeType: 'image/svg+xml',
  url: `${FILES}/c3-frame-colours.svg`,
}
const launchPlan = {
  id: 'att_plan',
  fileName: 'Cargo C3 launch plan.pdf',
  fileSize: 2_480_000,
  mimeType: 'application/pdf',
  url: `${FILES}/cargo-c3-launch-plan.pdf`,
}

// Oldest first; the API returns newest first.
const c3Messages = [
  message(C3, 'usr_ines', 'Press list for the launch is done: 34 cycling and family titles in NL, DE, DK and BE. Embargo stays at 5 March, 09:00.', 60 * 23),
  message(C3, 'usr_pieter', 'Production slot at the frame supplier is confirmed for week 3.', 60 * 22, {
    reactions: { '👍': reacted('usr_lukas', 'usr_chloe') },
  }),
  {
    ...message(C3, 'usr_lukas', 'Frame rev F is signed off with the supplier. The first 40 frames reach Utrecht on 18 January.', 236, {
      reactions: { '🎉': reacted('usr_sanne', 'usr_chloe', 'usr_ines', 'usr_pieter', 'usr_joris') },
      threadReplyCount: 3,
      threadLastReplyAt: minutesAgo(41),
    }),
    id: FRAME_SIGNOFF,
  },
  message(C3, 'usr_joris', 'Rad & Tour and Nordic Ride both asked for a C3 at their test-ride days in March. Can we spare two demo bikes?', 177, {
    threadReplyCount: 2,
    threadLastReplyAt: minutesAgo(52),
  }),
  message(C3, 'usr_ines', 'Updated launch plan with the dealer days and the press embargo. Comments welcome until Friday.', 96, {
    attachments: [launchPlan],
    reactions: { '👀': reacted('usr_sanne', 'usr_joris') },
  }),
  message(C3, 'usr_chloe', 'Final frame colours are in: **Sage** for the launch, **Sand** as the second colour.', 48, {
    attachments: [colourBoard],
    reactions: { '😍': reacted('usr_ines', 'usr_sanne', 'usr_joris'), '🔥': reacted('usr_lukas', 'usr_erik') },
  }),
  message(C3, 'usr_ines', 'Love the sage. Briefing the photographer for the Oudegracht shoot now.', 31),
  message(C3, 'usr_sanne', 'Great work, everyone. Let us go through the plan at Monday\'s stand-up.', 12, {
    reactions: { '👍': reacted('usr_chloe', 'usr_lukas', 'usr_ines', 'usr_pieter') },
  }),
]

/** The replies under Lukas's frame sign-off. */
const frameThread = [
  message(C3, 'usr_pieter', 'Can they put the 20 spare frames on the same truck?', 118, { parentId: FRAME_SIGNOFF }),
  message(C3, 'usr_lukas', 'Asked this morning. Yes, at no extra freight.', 96, { parentId: FRAME_SIGNOFF, reactions: { '🙌': reacted('usr_pieter') } }),
  message(C3, 'usr_chloe', 'Then we have bikes for the Oudegracht photos too. Moving the shoot to the 21st.', 41, { parentId: FRAME_SIGNOFF, reactions: { '👍': reacted('usr_ines', 'usr_lukas') } }),
]

// ── #customer-care ──────────────────────────────────────────────────────────

const CARE = 'ch_care'
const careMessages = [
  message(CARE, 'usr_giulia', 'Morning! 23 new tickets overnight, mostly delivery questions after the Black Friday orders.', 60 * 5),
  message(CARE, 'usr_amira', 'Thanks Giulia. Let us answer the delivery ones first with the "Where is my order" macro, then the rest.', 60 * 4.8, {
    reactions: { '👍': reacted('usr_giulia', 'usr_mehmet') },
  }),
  message(CARE, 'usr_giulia', 'Third E30 this week on a Trek T10 from the October batch. All three are in Germany. Rider in Berlin says the display goes dark after about 20 minutes of riding.', 98, {
    threadReplyCount: 3,
    threadLastReplyAt: minutesAgo(70),
  }),
  message(CARE, 'usr_mehmet', 'Sounds like the battery contacts again. Ask them to clean the contacts and reseat the battery, the steps are in the service manual under **Display error codes**.', 84),
  message(CARE, 'usr_amira', 'If it comes back, offer a swap through Rad & Tour in Köln. <@usr_joris> can you check they have a PowerPack 625 in stock?', 61),
  message(CARE, 'usr_joris', 'They have four on the shelf. I will let Katrin know a rider may come in this week.', 44, {
    reactions: { '🙏': reacted('usr_amira', 'usr_giulia') },
  }),
  message(CARE, 'usr_giulia', 'Perfect, replied to the rider and linked the ticket to the October batch report.', 19),
]

// ── #engineering, #general and the others: their last message only ─────────

const DM_JORIS = 'dm_joris'
const dmMessages = [
  message(DM_JORIS, 'usr_joris', 'Rad & Tour want 60 days payment terms instead of 30. In return they order 220 bikes next year, up from 160.', 40),
  message(DM_JORIS, 'usr_sanne', 'Good trade. Let us offer 45 days and meet them halfway. Can you check it with Femke?', 34),
  message(DM_JORIS, 'usr_joris', 'Femke says 45 days is fine. The new agreement is in WeldDrive under Dealer contracts.', 21, {
    attachments: [{ id: 'att_agreement', fileName: 'Rad & Tour agreement 2027.pdf', fileSize: 412_000, mimeType: 'application/pdf', url: `${FILES}/radtour-2027.pdf` }],
  }),
  message(DM_JORIS, 'usr_sanne', 'Thanks Joris, I will sign it this afternoon.', 9, { reactions: { '🙌': reacted('usr_joris') } }),
  message(DM_JORIS, 'usr_joris', 'Great. I will tell Katrin it is on its way.', 6),
]

const seed = { [C3]: c3Messages, [CARE]: careMessages, [DM_JORIS]: dmMessages }

const lastOf = (id) => seed[id]?.at(-1)

const channels = [
  channel(C3, 'cargo-c3-launch', 'Everything about the Cargo C3 launch in March', 'Launch on 5 March', 12),
  channel(CARE, 'customer-care', 'Rider questions, tickets and warranty cases', 'Tickets live in WeldDesk', 6),
  channel('ch_eng', 'engineering', 'Firmware, the Ride app and the webshop', null, 5, {
    lastMessageAt: minutesAgo(26), lastReadAt: minutesAgo(40), lastMessagePreview: 'Ravi: Display firmware 2.4 is on the test bikes. OTA rollout Monday if nothing breaks.',
  }),
  channel('ch_roadshow', 'dealer-roadshow', 'Spring test-ride days at our dealers', null, 8, {
    lastMessageAt: hoursAgo(2), lastReadAt: hoursAgo(1), lastMessagePreview: 'Erik: Nordic Ride confirmed 14 March for Stockholm.',
  }),
  channel('ch_general', 'general', 'Company-wide news', null, 14, {
    isDefault: true, lastMessageAt: hoursAgo(3), lastReadAt: hoursAgo(3), lastMessagePreview: 'Noor: Christmas lunch is on 19 December at 12:30, in the workshop.',
  }),
  channel('ch_random', 'random', 'Bikes, coffee and everything else', null, 14, {
    lastMessageAt: hoursAgo(20), lastReadAt: hoursAgo(20), lastMessagePreview: 'Tomasz: Who left a Fold F1 in the meeting room? 😄',
  }),
].map((ch) => {
  const last = lastOf(ch.id)
  if (!last) return ch
  return { ...ch, lastMessageAt: last.createdAt, lastReadAt: last.createdAt, lastMessagePreview: last.content }
})

const dm = (id, userId, minutes, preview, unread = false) => {
  const m = member(userId)
  return {
    id,
    type: 'dm',
    name: null,
    isArchived: false,
    isMuted: false,
    memberCount: 2,
    createdAt: '2025-03-03T09:00:00.000Z',
    lastMessageAt: minutesAgo(minutes),
    lastReadAt: minutesAgo(unread ? minutes + 5 : minutes),
    lastMessagePreview: preview,
    unreadMentionCount: 0,
    otherMembers: [chatMember(m)],
  }
}

const dms = [
  dm(DM_JORIS, 'usr_joris', 6, lastOf(DM_JORIS).content),
  dm('dm_femke', 'usr_femke', 47, 'The Q4 VAT return is ready for your approval.', true),
  dm('dm_chloe', 'usr_chloe', 140, 'Sent you the sage sample photos, they look great in daylight.'),
  dm('dm_noor', 'usr_noor', 60 * 26, 'Two new technicians start on 6 January.'),
]

const allChannels = [...channels, ...dms]

/** Chloé's colour board: the C3 drawn in its two frame colours. */
const COLOUR_BOARD_SVG = (() => {
  const bike = (x, frame, box) => `
  <g transform="translate(${x} 150)">
    <circle cx="70" cy="190" r="52" fill="none" stroke="#1f2937" stroke-width="9"/>
    <circle cx="70" cy="190" r="6" fill="#1f2937"/>
    <circle cx="352" cy="200" r="40" fill="none" stroke="#1f2937" stroke-width="9"/>
    <circle cx="352" cy="200" r="5" fill="#1f2937"/>
    <path d="M70 190 L150 196 L136 92 Z" fill="none" stroke="${frame}" stroke-width="12" stroke-linejoin="round"/>
    <path d="M150 196 L178 214 L318 214 L338 104" fill="none" stroke="${frame}" stroke-width="12" stroke-linejoin="round" stroke-linecap="round"/>
    <path d="M338 104 L352 200" fill="none" stroke="${frame}" stroke-width="9" stroke-linecap="round"/>
    <rect x="188" y="134" width="124" height="68" rx="8" fill="${box}"/>
    <rect x="148" y="150" width="34" height="46" rx="6" fill="#374151"/>
    <rect x="114" y="78" width="46" height="10" rx="5" fill="#1f2937"/>
    <path d="M326 86 L356 80" stroke="#1f2937" stroke-width="8" stroke-linecap="round"/>
  </g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">
  <rect width="1200" height="800" fill="#f5f2eb"/>
  <text x="60" y="88" font-family="Helvetica, Arial, sans-serif" font-size="40" font-weight="700" fill="#1f2937">Cargo C3 · frame colours</text>
  <text x="60" y="130" font-family="Helvetica, Arial, sans-serif" font-size="24" fill="#6b7280">Final selection, design review 3</text>
  <rect x="40" y="180" width="540" height="560" rx="24" fill="#ffffff"/>
  <rect x="620" y="180" width="540" height="560" rx="24" fill="#ffffff"/>
  ${bike(95, '#7d9478', '#a8b89f')}
  ${bike(675, '#c9ae82', '#e3d3b4')}
  <circle cx="100" cy="660" r="26" fill="#7d9478"/>
  <text x="142" y="656" font-family="Helvetica, Arial, sans-serif" font-size="30" font-weight="700" fill="#1f2937">Sage</text>
  <text x="142" y="690" font-family="Helvetica, Arial, sans-serif" font-size="22" fill="#6b7280">Launch colour · RAL 6021</text>
  <circle cx="680" cy="660" r="26" fill="#c9ae82"/>
  <text x="722" y="656" font-family="Helvetica, Arial, sans-serif" font-size="30" font-weight="700" fill="#1f2937">Sand</text>
  <text x="722" y="690" font-family="Helvetica, Arial, sans-serif" font-size="22" fill="#6b7280">Second colour · RAL 1001</text>
</svg>`
})()

const channelId = (url) => url.pathname.split('/')[3]

const handlers = [
  [/^GET \/api\/channels$/, () => list(channels)],
  ['GET /api/chat-dm', () => list(dms)],
  [/^GET \/api\/channels\/[^/]+$/, ({ url }) => ({ data: allChannels.find((c) => c.id === channelId(url)) ?? channels[0] })],
  [/^GET \/api\/channels\/[^/]+\/messages$/, ({ url }) => ({ data: { messages: [...(seed[channelId(url)] ?? [])].reverse(), hasMore: false } })],
  [/^GET \/api\/channels\/[^/]+\/members$/, ({ url }) => {
    const ch = allChannels.find((c) => c.id === channelId(url))
    if (ch?.type === 'dm') return { data: [MEMBERS[0], ...ch.otherMembers] }
    return { data: MEMBERS }
  }],
  [/^POST \/api\/channels\/[^/]+\/read$/, ({ url }) => ({ data: { channelId: channelId(url), lastReadAt: new Date().toISOString(), firstUnreadMessageId: null } })],
  [/^GET \/api\/chat-messages\/pinned$/, () => ({ data: [] })],
  [/^GET \/api\/chat-messages\/[^/]+$/, ({ url }) => {
    const id = url.pathname.split('/').pop()
    return { data: Object.values(seed).flat().find((m) => m.id === id) ?? c3Messages[4] }
  }],
  [/^GET \/api\/chat-messages$/, ({ url }) => (url.searchParams.get('parentId') === FRAME_SIGNOFF ? list(frameThread) : list([]))],
  [/^GET \/api\/chat-calls\/active\/[^/]+$/, () => ({ data: null })],
  ['GET /api/chat-sections', () => ({ data: [] })],
  ['GET /api/chat-drafts', () => list([])],
  ['GET /api/team-members', () => list(MEMBERS)],
]

/** The fixtures, plus the shared colour board. */
const mockRoutes = async (page, env) => {
  await page.route(`${FILES}/**`, (route) =>
    route.fulfill({ status: 200, headers: { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*' }, body: COLOUR_BOARD_SVG }),
  )
  await velvoort(handlers)(page, env)
}

// The mouse rests on the composer's empty bar, away from the messages' hover toolbar.
const restMouse = async (page) => page.mouse.move(900, 790)

/** Folds the app menu away, so the conversation gets the room. */
const foldMenu = async (page) => {
  await page.locator('[data-sidebar="trigger"]').first().click()
  await page.waitForTimeout(400)
}

/** Back to the newest message wherever a reflow (the menu folding, an image loading) left the list above it. */
const toLatest = async (page) => {
  await page.waitForTimeout(400)
  for (const button of await page.getByRole('button', { name: 'Jump to latest messages' }).all()) {
    if (await button.isVisible()) await button.click()
  }
  await page.waitForTimeout(800)
}

export default [
  appShot('weldchat', 1, 'The Cargo C3 launch channel, with a shared colour board, the launch plan and reactions', `/weldchat/${C3}`, "text=Let us go through the plan at Monday", {
    mockRoutes,
    steps: async (page) => {
      await page.locator(`img[alt="${colourBoard.fileName}"]`).waitFor()
      await foldMenu(page)
      await toLatest(page)
      await restMouse(page)
    },
  }),
  appShot('weldchat', 2, "A thread beside the channel: the team plans around the frame sign-off", `/weldchat/${C3}`, "text=Let us go through the plan at Monday", {
    mockRoutes,
    steps: async (page) => {
      await foldMenu(page)
      await page.getByText('3 replies').click()
      await page.getByText('Then we have bikes for the Oudegracht photos too').waitFor()
      await toLatest(page)
      await restMouse(page)
    },
  }),
  appShot('weldchat', 3, 'The customer care team working through a run of E30 error tickets', `/weldchat/${CARE}`, 'text=replied to the rider and linked the ticket', {
    mockRoutes,
    steps: async (page) => {
      await foldMenu(page)
      await toLatest(page)
      await restMouse(page)
    },
  }),
  appShot('weldchat', 4, 'A direct message about a dealer agreement, with the contract attached', `/weldchat/${DM_JORIS}`, 'text=I will tell Katrin', {
    mockRoutes,
    steps: async (page) => {
      await foldMenu(page)
      await toLatest(page)
      // The preview opens a direct message through the channel page, whose crumb
      // reads the channel name; the real DM page shows the person's name there.
      await page.evaluate(() => {
        for (const el of document.querySelectorAll('header *')) {
          if (el.childElementCount === 0 && el.textContent === '#null') el.textContent = 'Joris van Dam'
        }
      })
      await restMouse(page)
    },
  }),
]
