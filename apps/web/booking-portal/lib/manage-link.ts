/**
 * The cancel and reschedule links in a booking's emails:
 * `/{workspace}/{page}?booking={id}&token={token}&action=reschedule|cancel`.
 * The token is a credential, so the page takes it out of the address bar at
 * once and sends it as a bearer header from then on.
 */

export type ManageAction = 'reschedule' | 'cancel'

export interface ManageLink {
  bookingId: string
  token: string
  /** Which button of the email was clicked; null when neither (or an unknown one). */
  action: ManageAction | null
}

/** A booking id: letters, digits, `_` and `-`. */
const BOOKING_ID = /^[A-Za-z0-9_-]{1,64}$/
/** A manage token: base64url. */
const TOKEN = /^[A-Za-z0-9_-]{16,512}$/

/** The manage link in a query string (`?booking=…&token=…`), or null when it is not one. */
export function parseManageLink(search: string): ManageLink | null {
  const params = new URLSearchParams(search)
  const bookingId = params.get('booking')?.trim() ?? ''
  const token = params.get('token')?.trim() ?? ''
  if (!BOOKING_ID.test(bookingId) || !TOKEN.test(token)) return null
  const action = params.get('action')
  return { bookingId, token, action: action === 'reschedule' || action === 'cancel' ? action : null }
}

/** The address without the manage link's parameters, and without a trailing `?`. */
export function withoutManageParams(path: string, search: string, hash = ''): string {
  const params = new URLSearchParams(search)
  for (const name of ['booking', 'token', 'action']) params.delete(name)
  const rest = params.toString()
  const query = rest ? '?' + rest : ''
  return path + query + hash
}
