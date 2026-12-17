import type { JoinedSession, MeetingInfo } from '@/lib/contract'

export const info: MeetingInfo = {
  meetingId: 'mtg_1',
  title: 'Quarterly review',
  scheduledStart: '2026-12-18T09:00:00Z',
  scheduledEnd: '2026-12-18T10:00:00Z',
  status: 'scheduled',
  organizerName: 'Ada Host',
  workspaceName: 'Acme',
  hasActiveSession: true,
  attendees: [{ name: 'Bo', avatar: null }],
  attendeeCount: 1,
  waitingRoom: false,
}

export const joined: JoinedSession & { status: 'joined' } = {
  status: 'joined',
  meetingId: 'mtg_1',
  sessionId: 'mss_1',
  meetingTitle: 'Quarterly review',
  authToken: 'room-token',
  guestToken: 'guest-token',
  guestUserId: 'guest:guest@example.com',
  videoProvider: 'livekit',
  videoUrl: 'wss://livekit.example.org',
  waitingRoom: false,
  hostControls: { allowScreenShare: false },
}

export const guest = { name: 'Guest', email: 'guest@example.com' }
