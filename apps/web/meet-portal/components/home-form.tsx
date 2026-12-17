import { zodResolver } from '@hookform/resolvers/zod'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@weldsuite/ui/components/button'
import { Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form'
import { Input } from '@weldsuite/ui/components/input'
import { useMemo } from 'react'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { usePortal } from '@/components/portal-context'
import { meetingPath, parseMeetingLink } from '@/lib/join-link'

/**
 * The start page's one field: the meeting link from the invitation. A link
 * that names a meeting opens its page; anything else is pointed out under the
 * field once the guest leaves it or submits.
 */
export function HomeForm() {
  const { t, fill, publicOrigin } = usePortal()
  const navigate = useNavigate()
  const schema = useMemo(
    () =>
      z.object({
        link: z.string().refine((value) => parseMeetingLink(value) !== null, { message: t.home.invalid }),
      }),
    [t],
  )
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), mode: 'onTouched', defaultValues: { link: '' } })
  const example = `${publicOrigin.replace(/^https?:\/\//, '')}/…`

  return (
    <Form {...form}>
      <form
        noValidate
        className="flex w-full flex-col gap-4"
        onSubmit={form.handleSubmit(({ link }) => {
          const ref = parseMeetingLink(link)
          if (ref) void navigate({ href: meetingPath(ref) })
        })}
      >
        <FormField
          control={form.control}
          name="link"
          render={({ field }) => (
            <FormItem>
              <FormLabel>{t.home.linkLabel}</FormLabel>
              <FormControl>
                <Input
                  {...field}
                  type="text"
                  inputMode="url"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="go"
                  required
                />
              </FormControl>
              <FormDescription>{fill(t.home.linkHint, { example })}</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
        <Button type="submit">{t.home.submit}</Button>
      </form>
    </Form>
  )
}
