import RealtimeKit from '@cloudflare/realtimekit'
import { initLiveKitMeeting } from '@weldsuite/weldmeet-ui/providers/livekit'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createMeetingClient, leaveRoom, roomStateOf, stopLocalMedia, type MeetingClient } from '@/lib/client/meeting-client'
import { joined } from './fixtures'

vi.mock('@cloudflare/realtimekit', () => ({ default: { init: vi.fn(async () => ({ provider: 'realtimekit' })) } }))
vi.mock('@weldsuite/weldmeet-ui/providers/livekit', () => ({ initLiveKitMeeting: vi.fn(async () => ({ provider: 'livekit' })) }))

afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

const media = { audio: true, video: false, noiseSuppression: true }

function track() {
  return { stop: vi.fn() }
}

describe('createMeetingClient', () => {
  it("joins LiveKit's server when the join answer names it", async () => {
    const client = await createMeetingClient(joined, media)
    expect(client).toEqual({ provider: 'livekit' })
    expect(initLiveKitMeeting).toHaveBeenCalledWith({
      url: 'wss://livekit.example.org',
      token: 'room-token',
      defaults: { audio: true, video: false },
      noiseSuppression: true,
    })
    expect(RealtimeKit.init).not.toHaveBeenCalled()
  })

  it('joins RealtimeKit otherwise, with its noise suppression setting', async () => {
    const client = await createMeetingClient({ ...joined, videoProvider: 'realtimekit', videoUrl: null }, { ...media, noiseSuppression: false })
    expect(client).toEqual({ provider: 'realtimekit' })
    expect(RealtimeKit.init).toHaveBeenCalledWith({
      authToken: 'room-token',
      defaults: { audio: true, video: false, mediaConfiguration: { audio: { noiseSupression: false } } },
    })
    expect(initLiveKitMeeting).not.toHaveBeenCalled()
  })
})

describe('the room client', () => {
  it("reads the room's state from the client", () => {
    expect(roomStateOf({ self: { roomState: 'waitlisted' } } as unknown as MeetingClient)).toBe('waitlisted')
    expect(roomStateOf({ self: {} } as unknown as MeetingClient)).toBeUndefined()
  })

  it('stops every local track, even when a getter throws', () => {
    const tracks = { video: track(), audio: track(), rawVideo: track(), screenVideo: track() }
    const self = {
      videoTrack: tracks.video,
      audioTrack: tracks.audio,
      rawVideoTrack: tracks.rawVideo,
      get rawAudioTrack(): never {
        throw new Error('audio is off')
      },
      screenShareTracks: { video: tracks.screenVideo },
    }
    stopLocalMedia({ self } as unknown as MeetingClient)
    for (const one of Object.values(tracks)) expect(one.stop).toHaveBeenCalledTimes(1)
    expect(() => stopLocalMedia(null)).not.toThrow()
  })

  it('leaves the room and its media', async () => {
    const video = track()
    const leave = vi.fn(async () => undefined)
    await leaveRoom({ self: { videoTrack: video }, leave } as unknown as MeetingClient)
    expect(video.stop).toHaveBeenCalled()
    expect(leave).toHaveBeenCalled()
  })

  it('gives up on a client that does not answer after two seconds', async () => {
    vi.useFakeTimers()
    const leave = vi.fn(() => new Promise<void>(() => undefined))
    const left = vi.fn()
    void leaveRoom({ self: {}, leave } as unknown as MeetingClient).then(left)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(left).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(left).toHaveBeenCalled()
  })

  it('never throws when the client fails to leave', async () => {
    const leave = vi.fn(() => {
      throw new Error('gone')
    })
    await expect(leaveRoom({ self: {}, leave } as unknown as MeetingClient)).resolves.toBeUndefined()
  })
})
