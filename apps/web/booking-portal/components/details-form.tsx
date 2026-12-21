import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { CalendarClock, Loader2, X } from 'lucide-react'
import { useForm, type FieldErrors, type UseFormRegisterReturn } from 'react-hook-form'
import { Button } from '@weldsuite/ui/components/button'
import { Input } from '@weldsuite/ui/components/input'
import { NativeSelect } from '@weldsuite/ui/components/native-select'
import { Textarea } from '@weldsuite/ui/components/textarea'
import { Field, type FieldControlProps } from '@/components/field'
import { usePortal } from '@/components/portal-context'
import { StepHeading } from '@/components/step-heading'
import type { BookingQuestion, Slot } from '@/lib/contract'
import { addGuest, detailsSchema, emptyDetails, MAX_GUESTS, type DetailsValues } from '@/lib/details-form'
import { formatDate, formatTime } from '@/lib/zone'

export interface DetailsFormProps {
  questions: readonly BookingQuestion[]
  /** The time picked, shown at the top. */
  slot: Slot
  /** The booker's zone. */
  timezone: string
  use24h: boolean
  /** What was typed before, when the booker came back. */
  initial: DetailsValues | null
  submitting: boolean
  onBack: () => void
  onSubmit: (values: DetailsValues) => Promise<void>
}

/** The first error message of a form's errors, with the field it is on, in the order the form shows them. */
function firstError(errors: FieldErrors<DetailsValues>): string | null {
  for (const key of ['name', 'email', 'answers', 'notes', 'guests'] as const) {
    const error = errors[key]
    if (!error) continue
    if (Array.isArray(error)) {
      const inner = error.find((item) => item?.message)
      if (inner?.message) return inner.message
    } else if (error.message) {
      return error.message
    }
  }
  return null
}

/**
 * The booker's details: name, email, the page's questions, notes and guests.
 * React Hook Form with the Zod schema of lib/details-form.ts. A field is
 * checked when it is left (and once more as it is typed in, after that), the
 * submit button stays enabled until a valid form is sent, a failed submit puts
 * focus on the first field with an error, and an error that appears as the
 * booker leaves a field is said once through a polite live region.
 */
export function DetailsForm({ questions, slot, timezone, use24h, initial, submitting, onBack, onSubmit }: Readonly<DetailsFormProps>) {
  const { t, fill, intl } = usePortal()
  const baseId = useId()
  const schema = useMemo(() => detailsSchema(questions, t.details), [questions, t.details])
  const form = useForm<DetailsValues>({
    resolver: zodResolver(schema),
    defaultValues: initial ?? emptyDetails(questions),
    mode: 'onBlur',
    reValidateMode: 'onChange',
  })
  const { register, handleSubmit, setValue, watch, formState } = form
  const { errors, submitCount } = formState
  const guests = watch('guests')

  const [guestInput, setGuestInput] = useState('')
  const [guestError, setGuestError] = useState<string | null>(null)

  const addTyped = () => {
    if (!guestInput.trim()) return
    const result = addGuest(guests, guestInput)
    if (!result.ok) {
      setGuestError(
        result.reason === 'invalid'
          ? t.details.guestInvalid
          : result.reason === 'duplicate'
            ? t.details.guestDuplicate
            : fill(t.details.guestsTooMany, { max: MAX_GUESTS }),
      )
      return
    }
    setGuestError(null)
    setGuestInput('')
    setValue('guests', result.guests, { shouldDirty: true })
  }

  // An error that appears as the booker leaves a field is announced once, a moment later so it does not talk over
  // the field focus lands on. After a failed submit focus goes to the field and reads its error itself.
  const [announcement, setAnnouncement] = useState('')
  const lastShown = useRef<string | null>(null)
  const lastSubmit = useRef(submitCount)
  const message = firstError(errors)
  useEffect(() => {
    const submitted = submitCount !== lastSubmit.current
    lastSubmit.current = submitCount
    if (message === lastShown.current) return
    lastShown.current = message
    if (!message || submitted) {
      setAnnouncement('')
      return
    }
    const timer = window.setTimeout(() => setAnnouncement(`${t.details.errorLabel}: ${message}`), 500)
    return () => window.clearTimeout(timer)
  }, [message, submitCount, t.details.errorLabel])

  const day = formatDate(new Date(slot.start), timezone, intl)
  const range = `${formatTime(new Date(slot.start), timezone, intl, use24h)} – ${formatTime(new Date(slot.end), timezone, intl, use24h)}`
  const answerErrors = Array.isArray(errors.answers) ? errors.answers : []

  return (
    <form noValidate onSubmit={handleSubmit(onSubmit)} className="flex min-w-0 flex-col gap-5 p-4 md:p-6" aria-labelledby={`${baseId}-title`}>
      <StepHeading id={`${baseId}-title`} className="text-lg font-semibold">
        {t.details.heading}
      </StepHeading>

      <div className="flex items-start justify-between gap-3 rounded-lg border bg-muted/40 px-3.5 py-3">
        <div className="flex min-w-0 items-start gap-2.5">
          <CalendarClock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <div className="min-w-0 tabular-nums">
            <p className="text-sm font-medium">{day}</p>
            <p className="text-xs text-muted-foreground">
              {range} · {timezone}
            </p>
          </div>
        </div>
        <Button type="button" variant="link" size="sm" onClick={onBack} className="shrink-0 px-0">
          {t.details.change}
        </Button>
      </div>

      <Field id={`${baseId}-name`} label={t.details.nameLabel} required error={errors.name?.message}>
        {(control) => <Input {...control} {...register('name')} autoComplete="name" required aria-required="true" />}
      </Field>

      <Field id={`${baseId}-email`} label={t.details.emailLabel} required hint={t.details.emailHint} error={errors.email?.message}>
        {(control) => (
          <Input {...control} {...register('email')} type="email" autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} required aria-required="true" />
        )}
      </Field>

      {questions.map((question, index) => (
        <Field key={question.id} id={`${baseId}-q${index}`} label={question.label} required={question.required} error={answerErrors[index]?.message}>
          {(control) => <QuestionControl question={question} control={control} register={register(`answers.${index}`)} />}
        </Field>
      ))}

      <Field id={`${baseId}-notes`} label={t.details.notesLabel} hint={t.details.notesHint} error={errors.notes?.message}>
        {(control) => <Textarea {...control} {...register('notes')} rows={3} />}
      </Field>

      <Field id={`${baseId}-guest`} label={t.details.guestsLabel} hint={fill(t.details.guestsHint, { max: MAX_GUESTS })} error={guestError ?? undefined}>
        {(control) => (
          <>
            <div className="flex gap-2">
              <Input
                {...control}
                type="email"
                value={guestInput}
                autoComplete="off"
                inputMode="email"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="done"
                placeholder={t.details.guestPlaceholder}
                onChange={(event) => {
                  setGuestInput(event.target.value)
                  if (guestError) setGuestError(null)
                }}
                onKeyDown={(event) => {
                  // Enter adds the guest instead of sending the form (unless an input method is composing).
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    addTyped()
                  }
                }}
              />
              <Button type="button" variant="outline" className="shrink-0" onClick={addTyped}>
                {t.details.addGuest}
              </Button>
            </div>
            {guests.length > 0 ? (
              <ul aria-label={t.details.guestsAdded} className="flex flex-col gap-1.5">
                {guests.map((guest) => (
                  <li key={guest} className="flex h-9 items-center justify-between gap-2 rounded-md border px-3 text-sm">
                    <span className="truncate">{guest}</span>
                    <button
                      type="button"
                      aria-label={fill(t.details.removeGuest, { email: guest })}
                      onClick={() =>
                        setValue(
                          'guests',
                          guests.filter((other) => other !== guest),
                          { shouldDirty: true },
                        )
                      }
                      className="-me-1.5 rounded p-1 text-muted-foreground outline-none hover:text-destructive focus-visible:ring-[3px] focus-visible:ring-ring/60"
                    >
                      <X className="size-4" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </Field>

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>

      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="outline" onClick={onBack}>
          {t.details.back}
        </Button>
        <Button type="submit" disabled={submitting} className="accent-fill hover:opacity-90">
          {submitting ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {submitting ? t.details.confirming : t.details.confirm}
        </Button>
      </div>
    </form>
  )
}

function QuestionControl({
  question,
  control,
  register,
}: Readonly<{ question: BookingQuestion; control: FieldControlProps; register: UseFormRegisterReturn }>) {
  const { t } = usePortal()
  const required = question.required
  if (question.type === 'select' && question.options && question.options.length > 0) {
    return (
      <NativeSelect {...control} {...register} required={required} aria-required={required}>
        <option value="">{t.details.selectPlaceholder}</option>
        {question.options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </NativeSelect>
    )
  }
  if (question.type === 'textarea') return <Textarea {...control} {...register} rows={3} required={required} aria-required={required} />
  return <Input {...control} {...register} required={required} aria-required={required} />
}
