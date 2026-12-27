import { zodResolver } from '@hookform/resolvers/zod'
import { Alert, AlertDescription } from '@weldsuite/ui/components/alert'
import { Button } from '@weldsuite/ui/components/button'
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form'
import { Input } from '@weldsuite/ui/components/input'
import { PersonAvatar, PreviewDeviceControls, getInitials } from '@weldsuite/weldmeet-ui'
import { Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { z } from 'zod'
import { usePortal } from '@/components/portal-context'
import { SelfPreview } from '@/components/self-preview'
import type { PreviewMedia } from '@/components/use-preview-media'
import type { MeetingInfo } from '@/lib/contract'
import { clearGuestIdentity, readGuestIdentity } from '@/lib/guest-identity'
import type { Guest, JoinError } from '@/lib/join-state'

/** Something with an `@`, a dot after it and no spaces: the backend decides the rest. */
const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/

interface LandingProps {
  info: MeetingInfo
  workspaceId: string
  joinCode: string
  media: PreviewMedia
  colorSeed: string
  submitting: boolean
  error: JoinError | null
  onJoin: (guest: Guest) => void
}

/** The meeting's time in the guest's own time zone: the day, and the hours as a range. */
function useSchedule(info: MeetingInfo, intl: string): { date: string; time: string } | null {
  return useMemo(() => {
    if (!info.scheduledStart) return null
    const start = new Date(info.scheduledStart)
    if (Number.isNaN(start.getTime())) return null
    const end = info.scheduledEnd ? new Date(info.scheduledEnd) : null
    const date = new Intl.DateTimeFormat(intl, { dateStyle: 'full' }).format(start)
    const hours = new Intl.DateTimeFormat(intl, { timeStyle: 'short' })
    const time = end && !Number.isNaN(end.getTime()) && end > start ? hours.formatRange(start, end) : hours.format(start)
    return { date, time }
  }, [info.scheduledStart, info.scheduledEnd, intl])
}

/** Under the title: "in progress" while it runs, else when it is planned (if it is). */
function StatusLine({ active, schedule }: Readonly<{ active: boolean; schedule: { date: string; time: string } | null }>) {
  const { t, fill } = usePortal()
  if (active) return <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">{t.landing.inProgress}</p>
  if (!schedule) return null
  return <p className="text-sm text-muted-foreground">{fill(t.landing.schedule, schedule)}</p>
}

function MeetingDetails({ info }: Readonly<{ info: MeetingInfo }>) {
  const { t, fill, intl } = usePortal()
  const schedule = useSchedule(info, intl)
  const more = info.attendeeCount - info.attendees.length
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        {info.workspaceName ? <p className="text-sm text-muted-foreground">{info.workspaceName}</p> : null}
        <h1 className="text-2xl font-semibold text-balance">{info.title || t.landing.defaultTitle}</h1>
        <StatusLine active={info.status === 'active'} schedule={schedule} />
        {info.organizerName ? <p className="text-sm text-muted-foreground">{fill(t.landing.hostedBy, { name: info.organizerName })}</p> : null}
      </div>
      {info.attendees.length > 0 ? (
        <div className="flex items-center gap-2">
          <span className="sr-only">{t.landing.invited}</span>
          <ul className="flex -space-x-2">
            {info.attendees.map((attendee, index) => (
              <li key={`${attendee.name}-${index}`} title={attendee.name}>
                <PersonAvatar
                  initials={getInitials(attendee.name)}
                  picture={attendee.avatar ?? null}
                  colorSeed={attendee.name}
                  className="size-8 border-2 border-background text-xs"
                />
                <span className="sr-only">{attendee.name}</span>
              </li>
            ))}
          </ul>
          {more > 0 ? <span className="text-sm text-muted-foreground">{fill(t.landing.moreInvited, { count: more })}</span> : null}
        </div>
      ) : null}
    </div>
  )
}

/**
 * The meeting's landing page: the guest's camera and microphone to check, what
 * the meeting is, and their name and email to join with. The details they
 * joined with last time are filled in (this browser remembers them); "Not
 * you?" forgets them.
 */
export function Landing({ info, workspaceId, joinCode, media, colorSeed, submitting, error, onJoin }: Readonly<LandingProps>) {
  const { t, fill, appOrigin } = usePortal()
  const schema = useMemo(
    () =>
      z.object({
        name: z.string().trim().min(1, t.landing.nameRequired).max(255, t.landing.nameTooLong),
        email: z
          .string()
          .trim()
          .min(1, t.landing.emailRequired)
          .max(255, t.landing.emailTooLong)
          .regex(EMAIL, t.landing.emailInvalid),
      }),
    [t],
  )
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    mode: 'onTouched',
    defaultValues: { name: '', email: '' },
  })
  const [remembered, setRemembered] = useState(false)

  // localStorage is the browser's: read it once the page runs.
  useEffect(() => {
    const identity = readGuestIdentity()
    if (!identity) return
    // The fields are mounted already: keep them known, so an error below can focus one.
    form.reset(identity, { keepFieldsRef: true })
    setRemembered(true)
  }, [form])

  // The workspace blocks a word in the name: say so at the field, ready to change it. After the effect above, whose reset clears errors.
  const nameNotAllowed = error === 'nameNotAllowed'
  useEffect(() => {
    if (nameNotAllowed) form.setError('name', { type: 'server', message: t.errors.nameNotAllowed }, { shouldFocus: true })
  }, [nameNotAllowed, form, t])

  const forget = () => {
    clearGuestIdentity()
    setRemembered(false)
    form.reset({ name: '', email: '' })
    form.setFocus('name')
  }

  const name = useWatch({ control: form.control, name: 'name' })
  const signIn = appOrigin ? `${appOrigin}/w/${encodeURIComponent(workspaceId)}/weldmeet/join/${encodeURIComponent(joinCode)}` : null
  const errorText = error && !nameNotAllowed ? landingErrorText(t, error) : null

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-5xl flex-col justify-center gap-8 p-6 md:flex-row md:items-center md:gap-12">
      <section className="flex w-full flex-col gap-3 md:w-3/5">
        <SelfPreview
          stream={media.stream}
          videoOn={media.videoEnabled}
          name={name}
          colorSeed={colorSeed}
          label={t.landing.previewLabel}
          offLabel={t.landing.cameraOff}
        >
          <PreviewDeviceControls
            previewAudioEnabled={media.audioEnabled}
            previewVideoEnabled={media.videoEnabled}
            togglePreviewAudio={media.toggleAudio}
            togglePreviewVideo={media.toggleVideo}
            audioInputs={media.audioInputs}
            videoInputs={media.videoInputs}
            selectedAudioInputId={media.selectedAudioInputId}
            selectedVideoInputId={media.selectedVideoInputId}
            onChangeAudioInput={media.changeAudioInput}
            onChangeVideoInput={media.changeVideoInput}
            audioPermission={media.audioPermission}
            videoPermission={media.videoPermission}
          />
        </SelfPreview>
      </section>

      <section className="flex w-full flex-col gap-6 md:w-2/5">
        <MeetingDetails info={info} />
        <Form {...form}>
          <form noValidate className="flex flex-col gap-4" onSubmit={form.handleSubmit((values) => onJoin(values))}>
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.landing.nameLabel}</FormLabel>
                  <FormControl>
                    <Input {...field} type="text" autoComplete="name" enterKeyHint="next" required maxLength={255} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="email"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.landing.emailLabel}</FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      enterKeyHint="go"
                      required
                      maxLength={255}
                    />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <p className="text-xs text-muted-foreground">{t.landing.detailsHint}</p>
            {remembered ? (
              <p className="text-sm text-muted-foreground">
                {fill(t.landing.joiningAs, { name })}{' '}
                <Button type="button" variant="link" className="h-auto p-0" onClick={forget}>
                  {t.landing.notYou}
                </Button>
              </p>
            ) : null}
            {errorText ? (
              <Alert variant="destructive">
                <AlertDescription>{errorText}</AlertDescription>
              </Alert>
            ) : null}
            <Button type="submit" size="lg" disabled={submitting} aria-disabled={submitting}>
              {submitting ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              {submitting ? t.landing.joining : t.landing.join}
            </Button>
          </form>
        </Form>
        {signIn ? (
          <p className="text-sm text-muted-foreground">
            {t.landing.memberPrompt}{' '}
            <a className="font-medium text-foreground underline underline-offset-4" href={signIn}>
              {t.landing.signIn}
            </a>
          </p>
        ) : null}
      </section>
    </main>
  )
}

/** The landing page's line for a failed join. */
export function landingErrorText(t: ReturnType<typeof usePortal>['t'], error: JoinError): string {
  switch (error) {
    case 'inviteOnly':
      return t.errors.inviteOnly
    case 'locked':
      return t.errors.locked
    case 'nameNotAllowed':
      return t.errors.nameNotAllowed
    case 'invalid':
      return t.landing.emailInvalid
    case 'rateLimited':
      return t.errors.rateLimited
    case 'unreachable':
      return t.errors.unreachable
    case 'media':
      return t.errors.media
    case 'generic':
      return t.errors.generic
  }
}
