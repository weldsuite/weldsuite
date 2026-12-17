import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { usePreviewMedia } from '@/components/use-preview-media'
import { FakeMediaStream, fakeTrack, type FakeTrack } from './fakes'

interface FakeStatus {
  name: string
  state: PermissionState
  onchange: (() => void) | null
}

function device(kind: MediaDeviceKind, deviceId: string): MediaDeviceInfo {
  return { kind, deviceId, groupId: 'g', label: deviceId, toJSON: () => ({}) }
}

/** The browser's camera and microphone: what each request answers, the devices, and the permission states. */
function fakeMediaDevices() {
  const tracks: FakeTrack[] = []
  const statuses: FakeStatus[] = []
  const grant = (kind: 'audio' | 'video', deviceId = `${kind}-1`) => {
    const track = fakeTrack(kind, deviceId)
    tracks.push(track)
    return new FakeMediaStream([track])
  }
  const getUserMedia = vi.fn(async (constraints: MediaStreamConstraints) => {
    const kind = constraints.audio ? 'audio' : 'video'
    const wanted = constraints[kind]
    const deviceId = typeof wanted === 'object' ? (wanted.deviceId as { exact: string }).exact : undefined
    return grant(kind, deviceId)
  })
  const enumerateDevices = vi.fn(async () => [device('audioinput', 'mic-1'), device('videoinput', 'cam-1'), device('audiooutput', 'spk-1')])
  const listeners = new Set<() => void>()
  const mediaDevices = {
    getUserMedia,
    enumerateDevices,
    addEventListener: vi.fn((_event: string, listener: () => void) => listeners.add(listener)),
    removeEventListener: vi.fn((_event: string, listener: () => void) => listeners.delete(listener)),
  }
  const query = vi.fn(async ({ name }: { name: string }) => {
    const status: FakeStatus = { name, state: 'prompt', onchange: null }
    statuses.push(status)
    return status
  })
  vi.stubGlobal('navigator', { mediaDevices, permissions: { query } })
  return { tracks, statuses, getUserMedia, enumerateDevices, mediaDevices, listeners, query }
}

function refused(name: string) {
  return Object.assign(new Error(name), { name })
}

beforeEach(() => {
  vi.stubGlobal('MediaStream', FakeMediaStream)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('usePreviewMedia', () => {
  it('asks for nothing until it is active', () => {
    const browser = fakeMediaDevices()
    const { result } = renderHook(() => usePreviewMedia(false))
    expect(browser.getUserMedia).not.toHaveBeenCalled()
    expect(result.current.stream).toBeNull()
  })

  it('does nothing in a browser without media devices', () => {
    vi.stubGlobal('navigator', {})
    const { result } = renderHook(() => usePreviewMedia(true))
    expect(result.current).toMatchObject({ stream: null, audioPermission: 'unknown', videoPermission: 'unknown' })
  })

  it('asks for the microphone and the camera separately, and lists the devices', async () => {
    const browser = fakeMediaDevices()
    const { result } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(result.current.audioInputs).toHaveLength(1))
    expect(browser.getUserMedia.mock.calls.map(([constraints]) => constraints)).toEqual([{ audio: true }, { video: true }])
    expect(result.current.stream?.getTracks()).toHaveLength(2)
    expect(result.current).toMatchObject({
      audioEnabled: true,
      videoEnabled: true,
      audioPermission: 'granted',
      videoPermission: 'granted',
      selectedAudioInputId: 'audio-1',
      selectedVideoInputId: 'video-1',
    })
    expect(result.current.videoInputs.map((d) => d.deviceId)).toEqual(['cam-1'])
  })

  it("follows the browser's permission as it changes", async () => {
    const browser = fakeMediaDevices()
    const { result } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(browser.statuses).toHaveLength(2))
    await waitFor(() => expect(result.current.audioPermission).toBe('granted'))
    const camera = browser.statuses.find((status) => status.name === 'camera')!
    camera.state = 'denied'
    act(() => camera.onchange?.())
    expect(result.current.videoPermission).toBe('denied')
  })

  it('turns a device off by muting its track, and on again', async () => {
    const browser = fakeMediaDevices()
    const { result } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(result.current.stream).not.toBeNull())
    const [audio, video] = browser.tracks
    act(() => result.current.toggleAudio())
    expect([result.current.audioEnabled, audio!.enabled, audio!.stop.mock.calls.length]).toEqual([false, false, 0])
    act(() => result.current.toggleVideo())
    expect([result.current.videoEnabled, video!.enabled]).toEqual([false, false])
    act(() => result.current.toggleVideo())
    expect([result.current.videoEnabled, video!.enabled]).toEqual([true, true])
  })

  it('swaps one device for another, keeping the other and the on/off choice', async () => {
    const browser = fakeMediaDevices()
    const { result } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(result.current.stream).not.toBeNull())
    act(() => result.current.toggleAudio())
    const [oldAudio, video] = browser.tracks
    act(() => result.current.changeAudioInput('mic-2'))
    await waitFor(() => expect(result.current.selectedAudioInputId).toBe('mic-2'))
    expect(browser.getUserMedia).toHaveBeenLastCalledWith({ audio: { deviceId: { exact: 'mic-2' } } })
    expect(oldAudio!.stop).toHaveBeenCalled()
    const swapped = result.current.stream as unknown as FakeMediaStream
    expect(swapped.getVideoTracks()).toEqual([video])
    expect(swapped.getAudioTracks()[0]?.enabled).toBe(false)
    act(() => result.current.changeVideoInput('cam-2'))
    await waitFor(() => expect(result.current.selectedVideoInputId).toBe('cam-2'))
    expect(video!.stop).toHaveBeenCalled()
  })

  it('keeps the device there was when the new one fails or is not named', async () => {
    const browser = fakeMediaDevices()
    const { result } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(result.current.stream).not.toBeNull())
    const calls = browser.getUserMedia.mock.calls.length
    act(() => result.current.changeVideoInput(''))
    expect(browser.getUserMedia).toHaveBeenCalledTimes(calls)
    browser.getUserMedia.mockRejectedValueOnce(refused('NotFoundError'))
    act(() => result.current.changeVideoInput('cam-9'))
    await waitFor(() => expect(browser.getUserMedia).toHaveBeenCalledTimes(calls + 1))
    expect(result.current.selectedVideoInputId).toBe('video-1')
    browser.getUserMedia.mockResolvedValueOnce(new FakeMediaStream([]))
    act(() => result.current.changeAudioInput('mic-9'))
    await waitFor(() => expect(browser.getUserMedia).toHaveBeenCalledTimes(calls + 2))
    expect(result.current.selectedAudioInputId).toBe('audio-1')
  })

  it('turns off a device the guest refused, and marks a missing one as asked', async () => {
    const browser = fakeMediaDevices()
    browser.getUserMedia.mockRejectedValueOnce(refused('NotAllowedError')).mockRejectedValueOnce(refused('NotFoundError'))
    browser.query.mockRejectedValue(new TypeError('not a permission'))
    const { result } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(result.current.audioPermission).toBe('denied'))
    expect(result.current).toMatchObject({ stream: null, audioEnabled: false, videoEnabled: false, videoPermission: 'prompt' })
  })

  it('keeps a granted permission when the device itself fails', async () => {
    const browser = fakeMediaDevices()
    browser.query.mockImplementation(async ({ name }) => ({ name, state: 'granted', onchange: null }))
    let failAudio: (error: Error) => void = () => undefined
    browser.getUserMedia.mockImplementationOnce(() => new Promise((_resolve, reject) => (failAudio = reject)))
    const { result } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(result.current.audioPermission).toBe('granted'))
    await act(async () => failAudio(refused('NotAllowedError')))
    await waitFor(() => expect(result.current.audioEnabled).toBe(false))
    expect(result.current.audioPermission).toBe('granted')
    expect(result.current.stream?.getTracks()).toHaveLength(1)
  })

  it('lists the devices again when they change, and keeps the list when it cannot', async () => {
    const browser = fakeMediaDevices()
    const { result } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(result.current.audioInputs).toHaveLength(1))
    browser.enumerateDevices.mockResolvedValueOnce([device('audioinput', 'mic-1'), device('audioinput', 'mic-2')])
    await act(async () => {
      for (const listener of browser.listeners) listener()
    })
    expect(result.current.audioInputs).toHaveLength(2)
    browser.enumerateDevices.mockRejectedValueOnce(new Error('busy'))
    await act(async () => {
      for (const listener of browser.listeners) listener()
    })
    expect(result.current.audioInputs).toHaveLength(2)
  })

  it('lets the camera and microphone go for the video client, and when it stops', async () => {
    const browser = fakeMediaDevices()
    const { result, unmount } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(result.current.stream).not.toBeNull())
    act(() => result.current.release())
    expect(result.current.stream).toBeNull()
    for (const track of browser.tracks) expect(track.stop).toHaveBeenCalled()
    unmount()
    expect(browser.mediaDevices.removeEventListener).toHaveBeenCalledWith('devicechange', expect.any(Function))
    expect(browser.statuses.every((status) => status.onchange === null)).toBe(true)
  })

  it('stops what it was given after it stopped', async () => {
    const browser = fakeMediaDevices()
    let grantAudio: (stream: FakeMediaStream) => void = () => undefined
    browser.getUserMedia.mockImplementationOnce(() => new Promise((resolve) => (grantAudio = resolve)))
    const { unmount } = renderHook(() => usePreviewMedia(true))
    await waitFor(() => expect(browser.getUserMedia).toHaveBeenCalledTimes(2))
    unmount()
    const late = fakeTrack('audio')
    await act(async () => grantAudio(new FakeMediaStream([late])))
    await waitFor(() => expect(late.stop).toHaveBeenCalled())
    expect(browser.enumerateDevices).not.toHaveBeenCalled()
  })
})
