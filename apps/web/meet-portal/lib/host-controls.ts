/**
 * The meeting's host controls as a guest's room applies them: the switches
 * the join answer carries, and those a host broadcasts while the meeting runs
 * (`call:host-controls-updated`).
 */
import type { MeetingRoomViewProps } from '@weldsuite/weldmeet-ui'
import type { HostControlSwitches } from '@/lib/contract'

type RoomHostControls = NonNullable<MeetingRoomViewProps['hostControls']>

/** The room's policy for a guest: the meeting's switches, the permissive defaults where it names none. */
export function roomHostControls(switches: HostControlSwitches): RoomHostControls {
  const flag = (name: string, fallback: boolean) => switches[name] ?? fallback
  return {
    hostManagement: flag('hostManagement', true),
    allowScreenShare: flag('allowScreenShare', true),
    allowMicrophone: flag('allowMicrophone', true),
    allowVideo: flag('allowVideo', true),
    allowHandRaise: flag('allowHandRaise', true),
    allowReactions: flag('allowReactions', true),
    allowAnnotations: flag('allowAnnotations', true),
    allowVirtualBackgrounds: flag('allowVirtualBackgrounds', true),
    allowParticipantRecord: flag('allowParticipantRecord', false),
    enableCaptions: flag('enableCaptions', false),
  }
}

/** The switches a host's `call:host-controls-updated` broadcast carries, or null. */
export function broadcastSwitches(payload: Record<string, unknown> | undefined): HostControlSwitches | null {
  const json = payload?.controlsJson
  if (typeof json !== 'string' || !json) return null
  try {
    const parsed: unknown = JSON.parse(json)
    if (!parsed || typeof parsed !== 'object') return null
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
  } catch {
    return null
  }
}
