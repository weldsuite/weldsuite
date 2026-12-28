import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { useI18n } from '@/lib/i18n/provider';
import { Button } from '@weldsuite/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@weldsuite/ui/components/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { Input } from '@weldsuite/ui/components/input';
import { NativeSelect } from '@weldsuite/ui/components/native-select';
import type { SocialPlatform } from '@weldsuite/app-api-client/domains/social';
import { useCreateSocialAccount, useSocialAccounts } from '@/hooks/queries/use-social-queries';
import { isMediaUrl, toastError } from '../lib/feedback';

const PLATFORMS = ['facebook', 'instagram', 'twitter', 'linkedin', 'tiktok'] as const satisfies readonly SocialPlatform[];

/** A handle as typed, without its `@`. */
const handleOf = (text: string) => text.trim().replace(/^@/, '');

const EMPTY = { platform: 'facebook' as SocialPlatform, name: '', username: '', profileUrl: '' };

interface AddAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** With the new account's id. */
  onAdded?: (id: string) => void;
}

/** Adds an account to plan posts for. Nothing is connected to the network. */
export function AddAccountDialog({ open, onOpenChange, onAdded }: Readonly<AddAccountDialogProps>) {
  const { t } = useI18n();
  const ta = t.social.accounts;
  const { data: accountsData } = useSocialAccounts();
  const createAccount = useCreateSocialAccount();

  const schema = useMemo(
    () =>
      z
        .object({
          platform: z.enum(PLATFORMS),
          name: z.string().trim().min(1, ta.nameRequired).max(255, ta.tooLong),
          username: z.string().max(255, ta.tooLong),
          profileUrl: z
            .string()
            .trim()
            .max(1000, ta.linkInvalid)
            .refine((url) => url === '' || isMediaUrl(url), ta.linkInvalid),
        })
        .superRefine((values, ctx) => {
          const handle = handleOf(values.username).toLowerCase();
          const taken = (accountsData?.data ?? []).some(
            (account) => account.platform === values.platform && account.username?.toLowerCase() === handle,
          );
          if (handle && taken) ctx.addIssue({ code: 'custom', message: ta.alreadyAdded, path: ['username'] });
        }),
    [accountsData, ta],
  );

  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: EMPTY });

  const handleOpenChange = (next: boolean) => {
    if (!next) form.reset(EMPTY);
    onOpenChange(next);
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const res = await createAccount.mutateAsync({
        platform: values.platform,
        name: values.name,
        username: handleOf(values.username) || undefined,
        profileUrl: values.profileUrl || undefined,
      });
      toast.success(t.social.messages.accountAdded);
      handleOpenChange(false);
      onAdded?.(res.data.id);
    } catch (err) {
      toastError(t.social.messages.accountAddFailed, err);
    }
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{ta.addAccount}</DialogTitle>
          <DialogDescription>{ta.planningOnly}</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              // Opened from the composer, React would bubble this to it.
              event.stopPropagation();
              void onSubmit(event);
            }}
          >
            <FormField
              control={form.control}
              name="platform"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{ta.network}</FormLabel>
                  <FormControl>
                    <NativeSelect {...field}>
                      {PLATFORMS.map((platform) => (
                        <option key={platform} value={platform}>
                          {ta.platforms[platform]}
                        </option>
                      ))}
                    </NativeSelect>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{ta.name}</FormLabel>
                  <FormControl>
                    <Input {...field} autoComplete="off" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="username"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{ta.handle}</FormLabel>
                  <FormControl>
                    <Input {...field} autoComplete="off" autoCapitalize="none" spellCheck={false} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="profileUrl"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{ta.profileLink}</FormLabel>
                  <FormControl>
                    <Input {...field} type="url" inputMode="url" autoComplete="off" placeholder="https://" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                {t.social.actions.cancel}
              </Button>
              <Button type="submit" disabled={createAccount.isPending}>
                {createAccount.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {ta.addAccount}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
