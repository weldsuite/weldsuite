/**
 * What the backend's public booking routes (`/public/booking/*`,
 * rust/modules/calendar/src/public.rs) answer, as the page reads it through
 * the `/api/*` proxy. Parsed, not cast: an answer of another shape is treated
 * as a failed call.
 */
import { z } from 'zod'
import { sanitizeAvailability } from '@/lib/availability'

const text = z
  .string()
  .nullish()
  .transform((value) => value ?? '')

const nullable = z
  .string()
  .nullish()
  .transform((value) => value ?? null)

const rangeSchema = z.object({ start: z.string(), end: z.string() })

/** The weekly hours; a range that can never hold a slot is dropped. */
const availabilitySchema = z
  .record(z.string(), z.array(rangeSchema).catch([]))
  .catch({})
  .transform((value) => sanitizeAvailability(value))

const dateOverrideSchema = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), slots: z.array(rangeSchema) })

/** A malformed override is ignored, the rest still apply. */
const dateOverridesSchema = z
  .array(z.unknown())
  .catch([])
  .transform((items) =>
    items.flatMap((item) => {
      const parsed = dateOverrideSchema.safeParse(item)
      return parsed.success ? [parsed.data] : []
    }),
  )

export const questionSchema = z.object({
  id: z.string(),
  label: text,
  type: z.string().catch('text'),
  required: z.boolean().catch(false),
  options: z.array(z.string()).nullish().catch(undefined),
})
export type BookingQuestion = z.infer<typeof questionSchema>

const workspaceSchema = z.object({ slug: z.string(), name: text, logoUrl: nullable })
const hostSchema = z.object({ name: text })

/** A booking page: its rules, its questions, how it looks. */
const pageSchema = z.object({
  id: z.string(),
  name: text,
  slug: z.string(),
  description: nullable,
  duration: z.number().int().positive(),
  color: nullable,
  locationType: nullable,
  locationValue: nullable,
  availability: availabilitySchema,
  dateOverrides: dateOverridesSchema,
  questions: z.array(questionSchema).catch([]),
  minNotice: z.number().int().nullish().transform((value) => value ?? null),
  maxAdvance: z.number().int().nullish().transform((value) => value ?? null),
  confirmationMessage: nullable,
  timezone: z.string().min(1),
})

/** `GET /pages/{workspace}/{pageSlug}`: what the booking page shows. */
export const pageInfoSchema = z.object({
  workspace: workspaceSchema,
  host: hostSchema,
  page: pageSchema,
})
export type PageInfo = z.infer<typeof pageInfoSchema>

/** One time the page offers, in UTC. */
export const slotSchema = z.object({ start: z.string(), end: z.string(), available: z.boolean() })
export type Slot = z.infer<typeof slotSchema>

/** `GET /pages/{workspace}/{pageSlug}/slots`. */
export const slotsSchema = z.array(slotSchema)

export const EMAIL_DELIVERIES = ['sent', 'failed', 'partial'] as const
export type EmailDelivery = (typeof EMAIL_DELIVERIES)[number]
/** What the page says when it does not know: the safer thing to say. */
const emailDelivery = z.enum(EMAIL_DELIVERIES).catch('failed')

/** `POST …/bookings` and `POST …/reschedule`. */
export const bookingResultSchema = z.object({
  bookingId: z.string(),
  manageToken: nullable,
  meetingUrl: nullable,
  emailDelivery,
})
export type BookingResult = z.infer<typeof bookingResultSchema>

/** An invited guest, as an email address: the backend may send the address alone or with a name. */
const guestSchema = z.union([z.string(), z.object({ email: z.string() })]).transform((value) => (typeof value === 'string' ? value : value.email))

/**
 * `GET /bookings/{workspace}/{bookingId}`: a booking, opened from the link in
 * its email, with its own page. That page may since have been renamed,
 * switched off or deleted: the link still opens the booking, and `bookable`
 * says whether it can still be moved.
 */
export const manageViewSchema = z.object({
  booking: z.object({
    id: z.string(),
    status: z.string(),
    startTime: z.string(),
    endTime: z.string(),
    bookerName: text,
    guests: z.array(guestSchema).catch([]),
    timezone: nullable,
    meetingUrl: nullable,
  }),
  page: pageSchema.extend({ bookable: z.boolean().catch(true) }),
  workspace: workspaceSchema,
  host: hostSchema,
})
export type ManageView = z.infer<typeof manageViewSchema>

/** `POST …/cancel`. */
export const cancelResultSchema = z.object({ status: z.string(), emailDelivery })
export type CancelResult = z.infer<typeof cancelResultSchema>

/** The backend's error envelope. */
export const errorEnvelopeSchema = z.object({
  error: z.object({ code: z.string(), message: z.string().optional() }),
})
