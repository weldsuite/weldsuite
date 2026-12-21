/**
 * Where a booking takes place, ported from the old portal. Pure.
 */

export interface LocationFields {
  locationType: string | null
  locationValue: string | null
  /** The WeldMeet join link created for the booking, when there is one. */
  meetingUrl?: string | null
}

const HTTP_URL = /^https?:\/\//i

/** True for an http(s) link: the only kind that is ever rendered as a clickable href. */
export function isHttpUrl(value: string): boolean {
  return HTTP_URL.test(value)
}

/** The link to join a video booking: its WeldMeet link, else the page's own link. */
export function joinUrlOf(fields: LocationFields): string | null {
  if (fields.locationType !== 'video') return null
  return fields.meetingUrl?.trim() || fields.locationValue?.trim() || null
}

/**
 * The text for a calendar entry's "where": the join link for video, the typed
 * value for phone / in person, null when there is nothing to say.
 */
export function calendarLocationOf(fields: LocationFields): string | null {
  if (fields.locationType === 'video') return joinUrlOf(fields)
  return fields.locationValue?.trim() || null
}

/** Which of the page's location labels applies. */
export type LocationKind = 'weldmeet' | 'video' | 'phone' | 'inPerson' | 'other'

/**
 * The kind of place: a video page without a link of its own is WeldMeet; any
 * other type the page does not know reads as "see the invitation".
 */
export function locationKindOf(fields: Pick<LocationFields, 'locationType' | 'locationValue'>): LocationKind | null {
  switch (fields.locationType) {
    case null:
    case '':
      return null
    case 'video':
      return fields.locationValue?.trim() ? 'video' : 'weldmeet'
    case 'phone':
      return 'phone'
    case 'in_person':
    case 'in-person':
    case 'inperson':
    case 'physical':
      return 'inPerson'
    default:
      return 'other'
  }
}
