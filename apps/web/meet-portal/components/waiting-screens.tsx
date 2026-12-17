import { Button } from '@weldsuite/ui/components/button'
import { PreviewDeviceControls } from '@weldsuite/weldmeet-ui'
import { Loader2 } from 'lucide-react'
import { usePortal } from '@/components/portal-context'
import { SelfPreview } from '@/components/self-preview'
import type { WaitReason } from '@/lib/join-state'

interface DeviceState {
  stream: MediaStream | null
  audioEnabled: boolean
  videoEnabled: boolean
  toggleAudio: () => void
  toggleVideo: () => void
}

interface WaitLayoutProps {
  title: string
  description: string
  name: string
  colorSeed: string
  devices: DeviceState
  onLeave: () => void
}

/** A waiting guest: their own camera, what they wait for (announced as it changes), and a way out. */
function WaitLayout({ title, description, name, colorSeed, devices, onLeave }: Readonly<WaitLayoutProps>) {
  const { t } = usePortal()
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col items-center justify-center gap-6 p-6">
      <SelfPreview
        stream={devices.stream}
        videoOn={devices.videoEnabled}
        name={name}
        colorSeed={colorSeed}
        label={t.landing.previewLabel}
        offLabel={t.landing.cameraOff}
      >
        <PreviewDeviceControls
          previewAudioEnabled={devices.audioEnabled}
          previewVideoEnabled={devices.videoEnabled}
          togglePreviewAudio={devices.toggleAudio}
          togglePreviewVideo={devices.toggleVideo}
        />
      </SelfPreview>
      <div role="status" className="flex flex-col items-center gap-2 text-center">
        <div className="flex items-center gap-2">
          <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-balance">{title}</h1>
        </div>
        <p className="text-sm text-muted-foreground text-pretty">{description}</p>
      </div>
      <Button type="button" variant="outline" onClick={onLeave}>
        {t.waiting.leave}
      </Button>
    </main>
  )
}

/** The session has not started (or the host is not in yet): the page asks to join again every few seconds. */
export function WaitingScreen({
  reason,
  ...rest
}: Readonly<{ reason: WaitReason; name: string; colorSeed: string; devices: DeviceState; onLeave: () => void }>) {
  const { t } = usePortal()
  const host = reason === 'host_must_join_first'
  return <WaitLayout title={host ? t.waiting.hostTitle : t.waiting.notStartedTitle} description={host ? t.waiting.host : t.waiting.notStarted} {...rest} />
}

/** Joined, but in the meeting's waiting room until someone lets the guest in. */
export function WaitingRoomScreen(props: Readonly<{ name: string; colorSeed: string; devices: DeviceState; onLeave: () => void }>) {
  const { t } = usePortal()
  return <WaitLayout title={t.waitingRoom.title} description={t.waitingRoom.description} {...props} />
}
