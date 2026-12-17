import type { PreviewPermission } from '@weldsuite/weldmeet-ui'
import { useCallback, useEffect, useRef, useState } from 'react'

export interface PreviewMedia {
  stream: MediaStream | null
  audioEnabled: boolean
  videoEnabled: boolean
  audioPermission: PreviewPermission
  videoPermission: PreviewPermission
  audioInputs: MediaDeviceInfo[]
  videoInputs: MediaDeviceInfo[]
  selectedAudioInputId: string
  selectedVideoInputId: string
  toggleAudio: () => void
  toggleVideo: () => void
  changeAudioInput: (deviceId: string) => void
  changeVideoInput: (deviceId: string) => void
  /** Stops the preview's tracks now, so the video client can have the camera and microphone. */
  release: () => void
}

type Kind = 'audio' | 'video'

function stopAll(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop())
}

/** The permission a failed request leaves: refused, unless already granted (then the device itself failed); else asked at least once. */
function permissionAfterFailure(previous: PreviewPermission, errorName: string | undefined): PreviewPermission {
  if (errorName === 'NotAllowedError') return previous === 'granted' ? previous : 'denied'
  return previous === 'unknown' ? 'prompt' : previous
}

/** The device a track came from. */
function deviceOf(track: MediaStreamTrack | undefined): string {
  return track?.getSettings().deviceId ?? ''
}

/**
 * The camera and microphone before joining, while `active`: asked for
 * separately (a combined request fails whole when either device is missing,
 * leaving a guest without a camera with no microphone either), with the
 * browser's permission state, the devices to pick from, and the guest's
 * on/off choice, which the join carries into the room. Turned off, a device's
 * track is muted, not stopped, so turning it on again needs no new prompt.
 */
export function usePreviewMedia(active: boolean): PreviewMedia {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [audioEnabled, setAudioEnabled] = useState(true)
  const [videoEnabled, setVideoEnabled] = useState(true)
  const [audioPermission, setAudioPermission] = useState<PreviewPermission>('unknown')
  const [videoPermission, setVideoPermission] = useState<PreviewPermission>('unknown')
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([])
  const [videoInputs, setVideoInputs] = useState<MediaDeviceInfo[]>([])
  const [selectedAudioInputId, setSelectedAudioInputId] = useState('')
  const [selectedVideoInputId, setSelectedVideoInputId] = useState('')
  const streamRef = useRef<MediaStream | null>(null)
  // The guest's on/off choice, for the callbacks: kept with the state by `setEnabled`.
  const enabledRef = useRef({ audio: true, video: true })

  const setEnabled = useCallback((kind: Kind, enabled: boolean) => {
    enabledRef.current = { ...enabledRef.current, [kind]: enabled }
    if (kind === 'audio') setAudioEnabled(enabled)
    else setVideoEnabled(enabled)
  }, [])

  const replaceStream = useCallback((next: MediaStream | null) => {
    if (streamRef.current !== next) stopAll(streamRef.current)
    streamRef.current = next
    setStream(next)
  }, [])

  const release = useCallback(() => replaceStream(null), [replaceStream])

  useEffect(() => {
    if (!active) return
    const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices
    if (!media?.getUserMedia) return
    let cancelled = false
    const permissionSetter = { audio: setAudioPermission, video: setVideoPermission }

    const refreshDevices = async () => {
      try {
        const devices = await media.enumerateDevices()
        if (cancelled) return
        setAudioInputs(devices.filter((d) => d.kind === 'audioinput'))
        setVideoInputs(devices.filter((d) => d.kind === 'videoinput'))
      } catch {
        // The pickers stay empty: the toggles still work.
      }
    }

    // What the browser says about each permission, and when it changes (Safari may not say).
    const statuses: PermissionStatus[] = []
    void (async () => {
      for (const kind of ['audio', 'video'] as const) {
        try {
          const status = await navigator.permissions.query({ name: (kind === 'audio' ? 'microphone' : 'camera') as PermissionName })
          if (cancelled) return
          permissionSetter[kind](status.state)
          status.onchange = () => {
            if (!cancelled) permissionSetter[kind](status.state)
          }
          statuses.push(status)
        } catch {
          // Not a permission this browser can be asked about.
        }
      }
    })()

    const acquire = async (kind: Kind): Promise<MediaStream | null> => {
      try {
        return await media.getUserMedia(kind === 'audio' ? { audio: true } : { video: true })
      } catch (error) {
        const name = (error as { name?: string } | null)?.name
        permissionSetter[kind]((previous) => permissionAfterFailure(previous, name))
        return null
      }
    }

    void (async () => {
      const [audio, video] = await Promise.all([acquire('audio'), acquire('video')])
      if (cancelled) {
        stopAll(audio)
        stopAll(video)
        return
      }
      const combined = new MediaStream([...(audio?.getAudioTracks() ?? []), ...(video?.getVideoTracks() ?? [])])
      combined.getAudioTracks().forEach((track) => (track.enabled = enabledRef.current.audio))
      combined.getVideoTracks().forEach((track) => (track.enabled = enabledRef.current.video))
      replaceStream(combined.getTracks().length > 0 ? combined : null)
      if (audio) setAudioPermission('granted')
      else setEnabled('audio', false)
      if (video) setVideoPermission('granted')
      else setEnabled('video', false)
      setSelectedAudioInputId(deviceOf(audio?.getAudioTracks()[0]))
      setSelectedVideoInputId(deviceOf(video?.getVideoTracks()[0]))
      await refreshDevices()
    })()

    media.addEventListener?.('devicechange', refreshDevices)
    return () => {
      cancelled = true
      media.removeEventListener?.('devicechange', refreshDevices)
      statuses.forEach((status) => (status.onchange = null))
      replaceStream(null)
    }
  }, [active, replaceStream, setEnabled])

  const toggleAudio = useCallback(() => {
    const next = !enabledRef.current.audio
    streamRef.current?.getAudioTracks().forEach((track) => (track.enabled = next))
    setEnabled('audio', next)
  }, [setEnabled])

  const toggleVideo = useCallback(() => {
    const next = !enabledRef.current.video
    streamRef.current?.getVideoTracks().forEach((track) => (track.enabled = next))
    setEnabled('video', next)
  }, [setEnabled])

  /** Swaps one device's track for another device's, keeping the other track and the on/off choice. */
  const changeInput = useCallback(
    async (kind: Kind, deviceId: string) => {
      const current = streamRef.current
      if (!deviceId || !current) return
      try {
        const fresh = await navigator.mediaDevices.getUserMedia(
          kind === 'audio' ? { audio: { deviceId: { exact: deviceId } } } : { video: { deviceId: { exact: deviceId } } },
        )
        const track = kind === 'audio' ? fresh.getAudioTracks()[0] : fresh.getVideoTracks()[0]
        if (!track) return
        track.enabled = enabledRef.current[kind]
        const others = kind === 'audio' ? current.getVideoTracks() : current.getAudioTracks()
        const replaced = kind === 'audio' ? current.getAudioTracks() : current.getVideoTracks()
        replaced.forEach((old) => old.stop())
        streamRef.current = new MediaStream([...others, track])
        setStream(streamRef.current)
        if (kind === 'audio') setSelectedAudioInputId(deviceOf(track) || deviceId)
        else setSelectedVideoInputId(deviceOf(track) || deviceId)
      } catch {
        // The device is gone or refused: keep the one there was.
      }
    },
    [],
  )

  return {
    stream,
    audioEnabled,
    videoEnabled,
    audioPermission,
    videoPermission,
    audioInputs,
    videoInputs,
    selectedAudioInputId,
    selectedVideoInputId,
    toggleAudio,
    toggleVideo,
    changeAudioInput: (deviceId) => void changeInput('audio', deviceId),
    changeVideoInput: (deviceId) => void changeInput('video', deviceId),
    release,
  }
}
