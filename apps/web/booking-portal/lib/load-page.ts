import { getBooking, getPage } from '@/lib/client/api'
import type { PageInfo } from '@/lib/contract'
import type { ManageStart } from '@/lib/flow'
import type { ManageLink } from '@/lib/manage-link'

export type Load =
  | { status: 'loading' }
  | { status: 'failed'; code: string }
  /** A manage link that opens no booking, on a page that is not there either. */
  | { status: 'invalid-link' }
  | { status: 'ready'; info: PageInfo; manage: ManageStart | null }

/**
 * What the address opens. A manage link opens its booking with the booking's
 * own page, whatever the page is called now or whether it still takes
 * bookings: a booker can always cancel. Only a link that opens no booking
 * falls back to the page the address names.
 */
export async function loadPage(workspace: string, slug: string, link: ManageLink | null): Promise<Load> {
  if (link) {
    const booking = await getBooking(workspace, link.bookingId, link.token)
    if (booking.ok) {
      const { workspace: brand, host, page } = booking.data
      return { status: 'ready', info: { workspace: brand, host, page }, manage: { kind: 'view', link, view: booking.data } }
    }
    if (booking.code !== 'INVALID_TOKEN' && booking.code !== 'NOT_FOUND') return { status: 'failed', code: booking.code }
  }
  const page = await getPage(workspace, slug)
  if (page.ok) return { status: 'ready', info: page.data, manage: link ? { kind: 'invalid' } : null }
  if (link && page.code === 'NOT_FOUND') return { status: 'invalid-link' }
  return { status: 'failed', code: page.code }
}
