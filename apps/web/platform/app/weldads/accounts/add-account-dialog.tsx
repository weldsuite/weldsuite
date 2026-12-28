'use client';

import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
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
import { CurrencySelect } from '@/components/currency-select';
import { getTranslations } from '@/lib/i18n';
import { useCreateWeldAdsAccount, type AdAccount } from '@/hooks/queries/use-weldads-queries';

const PLATFORMS = ['facebook', 'google'] as const;
const EMPTY = { platform: 'facebook' as (typeof PLATFORMS)[number], name: '', currency: 'EUR' };

interface AddAccountDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded?: (account: AdAccount) => void;
}

/** Adds an ad account to plan campaigns on. Nothing is connected to the platform. */
export function AddAccountDialog({ open, onOpenChange, onAdded }: Readonly<AddAccountDialogProps>) {
  const t = getTranslations('weldads').module;
  const createAccount = useCreateWeldAdsAccount();
  const schema = useMemo(
    () =>
      z.object({
        platform: z.enum(PLATFORMS),
        name: z.string().trim().min(1, t.accountNameRequired).max(255, t.nameTooLong),
        currency: z.string().min(1),
      }),
    [t],
  );
  const form = useForm<z.infer<typeof schema>>({ resolver: zodResolver(schema), defaultValues: EMPTY });

  const handleOpenChange = (next: boolean) => {
    if (!next) form.reset(EMPTY);
    onOpenChange(next);
  };

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      const account = await createAccount.mutateAsync(values);
      toast.success(t.accountAdded);
      handleOpenChange(false);
      onAdded?.(account);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.accountAddFailed);
    }
  });

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.addAccount}</DialogTitle>
          <DialogDescription>{t.planningOnly}</DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form noValidate className="space-y-4" onSubmit={(event) => void onSubmit(event)}>
            <FormField
              control={form.control}
              name="platform"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.platform}</FormLabel>
                  <FormControl>
                    <NativeSelect {...field}>
                      {PLATFORMS.map((platform) => (
                        <option key={platform} value={platform}>
                          {t.platforms[platform]}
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
                  <FormLabel>{t.accountName}</FormLabel>
                  <FormControl>
                    <Input {...field} autoComplete="off" />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="currency"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.currency}</FormLabel>
                  <FormControl>
                    <CurrencySelect {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
                {getTranslations('common').actions.cancel}
              </Button>
              <Button type="submit" disabled={createAccount.isPending}>
                {createAccount.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t.addAccount}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
