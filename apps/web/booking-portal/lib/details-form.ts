/**
 * The details form's rules: Zod 4 on React Hook Form (the resolver is
 * @hookform/resolvers/zod). The server checks all of it again; these are the
 * messages a booker reads before sending. The page's questions are part of
 * the schema, so it is built per page.
 */
import { z } from 'zod'
import type { BookingQuestion } from '@/lib/contract'
import type { PortalStrings } from '@/lib/i18n'

/** The most guests a booking takes (the backend's limit). */
export const MAX_GUESTS = 20

export interface DetailsValues {
  name: string
  email: string
  /** One answer per question of the page, in the page's order. */
  answers: string[]
  notes: string
  guests: string[]
}

type Messages = PortalStrings['details']

/** Whether an address looks like one: what `z.email()` accepts. */
export function isEmail(value: string): boolean {
  return z.email().safeParse(value).success
}

/** The guest list with `email` added: trimmed, no duplicates (any case), at most {@link MAX_GUESTS}; a reason when it is not added. */
export function addGuest(
  guests: readonly string[],
  email: string,
): { ok: true; guests: string[] } | { ok: false; reason: 'invalid' | 'duplicate' | 'full' } {
  const next = email.trim()
  if (!isEmail(next)) return { ok: false, reason: 'invalid' }
  if (guests.some((guest) => guest.toLowerCase() === next.toLowerCase())) return { ok: false, reason: 'duplicate' }
  if (guests.length >= MAX_GUESTS) return { ok: false, reason: 'full' }
  return { ok: true, guests: [...guests, next] }
}

export function emptyDetails(questions: readonly BookingQuestion[]): DetailsValues {
  return { name: '', email: '', answers: questions.map(() => ''), notes: '', guests: [] }
}

/** The schema of a page's details form, with its messages in the page's language. */
export function detailsSchema(questions: readonly BookingQuestion[], m: Messages) {
  return z.object({
    name: z.string().trim().min(1, m.nameRequired).max(255, m.nameTooLong),
    email: z
      .string()
      .trim()
      .min(1, m.emailRequired)
      .max(255, m.emailTooLong)
      .refine((value) => value === '' || isEmail(value), m.emailInvalid),
    answers: z.array(z.string().max(2000, m.answerTooLong)).superRefine((values, ctx) => {
      questions.forEach((question, index) => {
        const value = (values[index] ?? '').trim()
        if (value === '') {
          if (question.required) ctx.addIssue({ code: 'custom', message: m.answerRequired, path: [index] })
          return
        }
        const options = question.options ?? []
        if (question.type === 'select' && options.length > 0 && !options.includes(values[index] ?? '')) {
          ctx.addIssue({ code: 'custom', message: m.answerInvalid, path: [index] })
        }
      })
    }),
    notes: z.string().max(2000, m.notesTooLong),
    guests: z.array(z.email(m.guestInvalid)).max(MAX_GUESTS, m.guestsTooMany.replace('{max}', String(MAX_GUESTS))),
  })
}

/** The request body's answers: only the answered questions, by question id. */
export function answersById(questions: readonly BookingQuestion[], answers: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {}
  questions.forEach((question, index) => {
    const value = (answers[index] ?? '').trim()
    if (value) out[question.id] = value
  })
  return out
}
