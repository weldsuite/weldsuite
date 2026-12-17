/**
 * Stand-ins for the browser's media objects and the video client, which jsdom
 * does not have: just enough of each for the portal's components and hooks.
 */
import { vi } from 'vitest'
import type { MeetingClient } from '@/lib/client/meeting-client'

type Listener = (...args: never[]) => unknown

/** The `on` / `off` half of the client's event emitters, and `emit` for the test to speak for the client. */
export class Emitter {
  private readonly listeners = new Map<string, Set<Listener>>()

  on(event: string, listener: Listener): void {
    const set = this.listeners.get(event) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(event, set)
  }

  off(event: string, listener: Listener): void {
    this.listeners.get(event)?.delete(listener)
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) (listener as (...values: unknown[]) => unknown)(...args)
  }

  listenerCount(event: string): number {
    return this.listeners.get(event)?.size ?? 0
  }
}

export interface FakeTrack {
  kind: 'audio' | 'video'
  enabled: boolean
  stop: ReturnType<typeof vi.fn>
  getSettings: () => { deviceId?: string }
}

export function fakeTrack(kind: 'audio' | 'video', deviceId = `${kind}-1`): FakeTrack {
  return { kind, enabled: true, stop: vi.fn(), getSettings: () => ({ deviceId }) }
}

/** A MediaStream of fake tracks: `vi.stubGlobal('MediaStream', FakeMediaStream)`. */
export class FakeMediaStream {
  readonly tracks: FakeTrack[]

  constructor(tracks: readonly FakeTrack[] = []) {
    this.tracks = [...tracks]
  }

  getTracks(): FakeTrack[] {
    return [...this.tracks]
  }

  getAudioTracks(): FakeTrack[] {
    return this.tracks.filter((track) => track.kind === 'audio')
  }

  getVideoTracks(): FakeTrack[] {
    return this.tracks.filter((track) => track.kind === 'video')
  }
}

export function asStream(stream: FakeMediaStream): MediaStream {
  return stream as unknown as MediaStream
}

export function fakePeer(id: string, name: string) {
  return Object.assign(new Emitter(), { id, name, picture: null })
}

/** A joined video client: the guest (`self`), the others (`participants.joined`), the recorder and the captions. */
export function fakeClient() {
  const self = Object.assign(new Emitter(), {
    id: 'peer-self',
    name: 'Guest',
    audioEnabled: true,
    videoEnabled: true,
    videoTrack: fakeTrack('video') as FakeTrack | undefined,
    roomState: undefined as string | undefined,
    enableAudio: vi.fn(async () => {
      self.audioEnabled = true
    }),
    disableAudio: vi.fn(async () => {
      self.audioEnabled = false
    }),
    enableVideo: vi.fn(async () => {
      self.videoEnabled = true
    }),
    disableVideo: vi.fn(async () => {
      self.videoEnabled = false
    }),
    enableScreenShare: vi.fn(async () => undefined),
    disableScreenShare: vi.fn(async () => undefined),
  })
  const joined = Object.assign(new Emitter(), {
    peers: [] as Array<ReturnType<typeof fakePeer>>,
    toArray() {
      return [...joined.peers]
    },
  })
  const participants = Object.assign(new Emitter(), { joined, broadcastMessage: vi.fn(async () => undefined) })
  const recording = Object.assign(new Emitter(), { recordingState: 'IDLE' })
  return {
    self,
    participants,
    recording,
    ai: new Emitter(),
    join: vi.fn(async () => {
      self.roomState = 'joined'
    }),
    leave: vi.fn(async () => undefined),
  }
}

export type FakeClient = ReturnType<typeof fakeClient>

export function asClient(client: FakeClient): MeetingClient {
  return client as unknown as MeetingClient
}
