/**
 * Connect a mailbox the workspace already has with its SMTP and IMAP login, or
 * enter a new login for one that is connected. The server tries both logins
 * before it stores anything, so a mistake shows here, with the mail server's
 * own answer.
 */

import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { z } from 'zod';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { ErrorBanner } from '@weldsuite/ui/components/error-banner';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@weldsuite/ui/components/form';
import { Input } from '@weldsuite/ui/components/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { useTranslations } from '@weldsuite/i18n/client';
import {
  connectReachMailboxSchema,
  REACH_SMTP_PORTS,
  type ReachMailbox,
} from '@weldsuite/app-api-client/schemas/reach';
import { OutsideEuBadge, OutsideEuSwitchedOff } from '@/components/outside-eu/outside-eu-notice';
import { useConnectReachMailbox } from '@/hooks/queries/use-reach-queries';
import { mailServerAnswer, reachErrorMessage } from '@/lib/reach/errors';
import { createReachSchemaOptions } from '@/lib/reach/zod-error-map';

type ConnectInput = z.input<typeof connectReachMailboxSchema>;
type ConnectOutput = z.output<typeof connectReachMailboxSchema>;

const GOOGLE = { smtpHost: 'smtp.gmail.com', smtpPort: 587, imapHost: 'imap.gmail.com' } as const;

export function ConnectMailboxDialog({
  mailbox,
  onClose,
}: Readonly<{
  /** The connected mailbox to enter a new login for; omit to connect one. */
  mailbox?: ReachMailbox;
  onClose: () => void;
}>) {
  const t = useTranslations();
  const connect = useConnectReachMailbox();
  const [failure, setFailure] = useState<string | null>(null);
  const schemaOptions = useMemo(() => createReachSchemaOptions(t), [t]);

  const form = useForm<ConnectInput, unknown, ConnectOutput>({
    resolver: zodResolver(connectReachMailboxSchema, schemaOptions),
    defaultValues: {
      email: mailbox?.email ?? '',
      firstName: mailbox?.firstName ?? '',
      lastName: mailbox?.lastName ?? '',
      username: '',
      password: '',
      smtpHost: '',
      smtpPort: 587,
      imapHost: '',
    },
  });

  const useGoogle = () => {
    for (const [name, value] of Object.entries(GOOGLE)) {
      form.setValue(name as keyof typeof GOOGLE, value, { shouldDirty: true, shouldValidate: true });
    }
  };

  const submit = form.handleSubmit(async (values) => {
    setFailure(null);
    try {
      await connect.mutateAsync({ ...values, username: values.username || undefined });
      toast.success(t(mailbox ? 'reach.mailboxes.connect.updated' : 'reach.mailboxes.connect.connected'));
      onClose();
    } catch (error) {
      const answer = mailServerAnswer(error);
      const message = reachErrorMessage(error, t);
      setFailure(answer ? `${message} ${t('reach.mailboxes.connect.serverSaid', { answer })}` : message);
    }
  });

  const textField = (
    name: Exclude<keyof ConnectInput, 'smtpPort'>,
    props: React.ComponentProps<typeof Input> = {},
    hint?: string,
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <FormLabel>{t(`reach.mailboxes.connect.${name}`)}</FormLabel>
          <FormControl>
            <Input autoComplete="off" {...props} {...field} />
          </FormControl>
          {hint && <FormDescription>{hint}</FormDescription>}
          <FormMessage />
        </FormItem>
      )}
    />
  );

  return (
    <Dialog open onOpenChange={(open) => !open && !connect.isPending && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {mailbox
              ? t('reach.mailboxes.connect.newLoginTitle', { email: mailbox.email })
              : t('reach.mailboxes.connect.title')}
          </DialogTitle>
          <DialogDescription>{t('reach.mailboxes.connect.description')}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={submit} className="space-y-4" noValidate>
            <ErrorBanner error={failure} onDismiss={() => setFailure(null)} />

            {textField('email', {
              type: 'email',
              readOnly: Boolean(mailbox),
              className: mailbox ? 'bg-muted/50' : undefined,
              placeholder: 'sam@acme.com',
            })}
            <div className="grid gap-4 sm:grid-cols-2">
              {textField('firstName')}
              {textField('lastName')}
            </div>

            <div className="space-y-2 rounded-md border p-3 text-sm text-muted-foreground">
              <p>{t('reach.mailboxes.connect.providerHint')}</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={useGoogle}>
                  {t('reach.mailboxes.connect.useGoogle')}
                </Button>
                <OutsideEuBadge code="gmail" />
              </div>
              <OutsideEuSwitchedOff code="gmail" />
            </div>

            <div className="grid gap-4 sm:grid-cols-[1fr_7rem]">
              {textField('smtpHost', { placeholder: 'smtp.acme.com' })}
              <FormField
                control={form.control}
                name="smtpPort"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('reach.mailboxes.connect.smtpPort')}</FormLabel>
                    <Select value={String(field.value)} onValueChange={(value) => field.onChange(Number(value))}>
                      <FormControl>
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {REACH_SMTP_PORTS.map((port) => (
                          <SelectItem key={port} value={String(port)}>
                            {port}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            {textField('imapHost', { placeholder: 'imap.acme.com' }, t('reach.mailboxes.connect.imapHint'))}
            {textField('username', {}, t('reach.mailboxes.connect.usernameHint'))}
            {textField(
              'password',
              { type: 'password', autoComplete: 'new-password' },
              t('reach.mailboxes.connect.passwordHint'),
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={connect.isPending}>
                {t('common.actions.cancel')}
              </Button>
              <Button type="submit" disabled={connect.isPending}>
                {connect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t(connect.isPending ? 'reach.mailboxes.connect.checking' : 'reach.mailboxes.connect.submit')}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
