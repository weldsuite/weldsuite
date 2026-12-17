import { ParticipantAvatar, getInitials, getPersonTheme } from '@weldsuite/weldmeet-ui'
import { cn } from '@weldsuite/ui/lib/utils'
import { useEffect, useRef, type ReactNode } from 'react'

interface SelfPreviewProps {
  /** The camera's stream, or null while it is off or not there. */
  stream: MediaStream | null
  videoOn: boolean
  name: string
  /** What the person colour is picked by, so the tile keeps its colour in the room. */
  colorSeed: string
  /** The video's accessible name. */
  label: string
  /** What shows instead of the video while the camera is off. */
  offLabel: string
  /** Over the bottom of the tile: the device buttons. */
  children?: ReactNode
}

/**
 * The guest's own camera before they are in the room: the mirrored video, or
 * their initials on their person colour while the camera is off.
 */
export function SelfPreview({ stream, videoOn, name, colorSeed, label, offLabel, children }: Readonly<SelfPreviewProps>) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const showVideo = videoOn && stream !== null && stream.getVideoTracks().length > 0
  const theme = getPersonTheme(colorSeed)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.srcObject = showVideo ? stream : null
  }, [stream, showVideo])

  return (
    // A size container: the avatar is sized by the tile's smaller side (cqmin), so a narrow tile keeps it small.
    <div className="@container-[size] relative aspect-video w-full overflow-hidden rounded-xl bg-neutral-900">
      {showVideo ? (
        <video ref={videoRef} autoPlay muted playsInline aria-label={label} className="self-view size-full object-cover" />
      ) : (
        <div
          className={cn('flex size-full flex-col items-center justify-center gap-3', children ? 'pb-16' : null)}
          style={{ backgroundColor: theme.tile }}
        >
          <ParticipantAvatar initials={getInitials(name)} color={theme.avatar} />
          <p className="text-sm text-white/80">{offLabel}</p>
        </div>
      )}
      {children ? <div className="absolute inset-x-0 bottom-0 flex justify-center p-3">{children}</div> : null}
    </div>
  )
}
