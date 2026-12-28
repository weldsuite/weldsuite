'use client';

import { useEffect, useMemo } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Loader2 } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
} from '@weldsuite/ui/components/dialog';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Checkbox } from '@weldsuite/ui/components/checkbox';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@weldsuite/ui/components/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@weldsuite/ui/components/select';
import { toast } from 'sonner';
import { getLocale } from '@weldsuite/i18n';
import { getTranslations } from '@/lib/i18n';
import { getIntlLocale } from '@/lib/i18n/date-locale';
import { parseLocaleNumber } from '@/lib/i18n/parse-number';
import {
  useCreateWeldAdsCampaign,
  useUpdateWeldAdsCampaign,
  type AdAccount,
  type AdCampaignObjective,
  type AdCampaignRow,
} from '@/hooks/queries/use-weldads-queries';

const OBJECTIVES: AdCampaignObjective[] = [
  'OUTCOME_TRAFFIC',
  'OUTCOME_SALES',
  'OUTCOME_LEADS',
  'OUTCOME_AWARENESS',
  'OUTCOME_ENGAGEMENT',
  'OUTCOME_APP_PROMOTION',
];

/** An amount as typed, in minor units: `empty` for none, `invalid` for what is no amount above zero. */
function readBudget(text: string | undefined): number | 'empty' | 'invalid' {
  if (!text?.trim()) return 'empty';
  const amount = parseLocaleNumber(text, getIntlLocale(getLocale()));
  if (amount === null) return 'invalid';
  // `1.000` is one in English and a thousand in Dutch, and money has two
  // decimals at most: ask instead of saving a budget a thousand times too low.
  if (amount < 1000 && /[.,]\d{3,}\s*$/.test(text)) return 'invalid';
  const minor = Math.round(amount * 100);
  return minor > 0 ? minor : 'invalid';
}

const budgetOf = (text: string | undefined): number | undefined => {
  const budget = readBudget(text);
  return typeof budget === 'number' ? budget : undefined;
};

/** Minor units as an amount in the person's own notation. */
function budgetText(value: number | null | undefined): string {
  if (value == null) return '';
  return new Intl.NumberFormat(getIntlLocale(getLocale()), {
    useGrouping: false,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value / 100);
}

interface CampaignFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: AdAccount[];
  campaign?: AdCampaignRow | null;
}

export function CampaignFormDialog({
  open,
  onOpenChange,
  accounts,
  campaign,
}: Readonly<CampaignFormDialogProps>) {
  const t = getTranslations('weldads').module;
  const isEdit = !!campaign;
  const selectedAccounts = useMemo(() => accounts.filter((account) => account.isSelected), [accounts]);
  // A string, so the reset below runs when the first account changes, not on
  // every render (a new array each time looped until React gave up).
  const defaultAccountId = selectedAccounts[0]?.id ?? '';

  const schema = z
    .object({
      adAccountId: z.string().min(1, t.accountRequired),
      name: z.string().trim().min(1, t.nameRequired).max(255, t.nameTooLong),
      objective: z.enum([
        'OUTCOME_TRAFFIC',
        'OUTCOME_SALES',
        'OUTCOME_LEADS',
        'OUTCOME_AWARENESS',
        'OUTCOME_ENGAGEMENT',
        'OUTCOME_APP_PROMOTION',
      ]),
      dailyBudget: z.string().optional(),
      lifetimeBudget: z.string().optional(),
      startPaused: z.boolean(),
    })
    .superRefine((values, ctx) => {
      for (const field of ['dailyBudget', 'lifetimeBudget'] as const) {
        if (readBudget(values[field]) === 'invalid') {
          ctx.addIssue({
            code: 'custom',
            message: t.budgetInvalid.replace('{example}', budgetText(100_050)),
            path: [field],
          });
        }
      }
      // A campaign from the ad platform can have its budgets elsewhere: it keeps none.
      const needsBudget = !campaign || campaign.dailyBudget != null || campaign.lifetimeBudget != null;
      if (needsBudget && readBudget(values.dailyBudget) === 'empty' && readBudget(values.lifetimeBudget) === 'empty') {
        ctx.addIssue({ code: 'custom', message: t.budgetRequired, path: ['dailyBudget'] });
      }
    });

  type FormValues = z.infer<typeof schema>;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      adAccountId: campaign?.adAccountId ?? defaultAccountId,
      name: campaign?.name ?? '',
      objective: (campaign?.objective as AdCampaignObjective | undefined) ?? 'OUTCOME_TRAFFIC',
      dailyBudget: budgetText(campaign?.dailyBudget),
      lifetimeBudget: budgetText(campaign?.lifetimeBudget),
      startPaused: true,
    },
  });

  useEffect(() => {
    if (!open) return;
    form.reset({
      adAccountId: campaign?.adAccountId ?? defaultAccountId,
      name: campaign?.name ?? '',
      objective: (campaign?.objective as AdCampaignObjective | undefined) ?? 'OUTCOME_TRAFFIC',
      dailyBudget: budgetText(campaign?.dailyBudget),
      lifetimeBudget: budgetText(campaign?.lifetimeBudget),
      startPaused: true,
    });
  }, [campaign, form, open, defaultAccountId]);

  const createMutation = useCreateWeldAdsCampaign();
  const updateMutation = useUpdateWeldAdsCampaign();
  const pending = createMutation.isPending || updateMutation.isPending;

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) form.reset();
    onOpenChange(nextOpen);
  };

  const onSubmit = async (values: FormValues) => {
    const dailyBudget = budgetOf(values.dailyBudget);
    const lifetimeBudget = budgetOf(values.lifetimeBudget);

    try {
      if (isEdit && campaign) {
        await updateMutation.mutateAsync({
          id: campaign.id,
          name: values.name,
          objective: values.objective,
          // An emptied field takes that budget away.
          dailyBudget: dailyBudget ?? (campaign.dailyBudget == null ? undefined : null),
          lifetimeBudget: lifetimeBudget ?? (campaign.lifetimeBudget == null ? undefined : null),
        });
        toast.success(t.updateSuccess);
      } else {
        await createMutation.mutateAsync({
          adAccountId: values.adAccountId,
          name: values.name,
          objective: values.objective,
          status: values.startPaused ? 'PAUSED' : 'ACTIVE',
          dailyBudget,
          lifetimeBudget,
        });
        toast.success(t.createSuccess);
      }
      handleClose(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t.saveError);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{isEdit ? t.editCampaign : t.createCampaign}</DialogTitle>
          <DialogDescription>{t.budgetHint}</DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            {!isEdit && (
              <FormField
                control={form.control}
                name="adAccountId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t.account}</FormLabel>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={t.account} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {selectedAccounts.map((account) => (
                          <SelectItem key={account.id} value={account.id}>
                            {account.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />
            )}

            <FormField
              control={form.control}
              name="name"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.campaign}</FormLabel>
                  <FormControl>
                    <Input {...field} />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />

            <FormField
              control={form.control}
              name="objective"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.objective}</FormLabel>
                  <Select value={field.value} onValueChange={field.onChange}>
                    <FormControl>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      {OBJECTIVES.map((objective) => (
                        <SelectItem key={objective} value={objective}>
                          {t.objectives[objective]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <FormField
                control={form.control}
                name="dailyBudget"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t.dailyBudget}</FormLabel>
                    <FormControl>
                      <Input {...field} inputMode="decimal" placeholder={budgetText(1000)} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="lifetimeBudget"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t.lifetimeBudget}</FormLabel>
                    <FormControl>
                      <Input {...field} inputMode="decimal" placeholder={budgetText(10_000)} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>

            {!isEdit && (
              <FormField
                control={form.control}
                name="startPaused"
                render={({ field }) => (
                  <FormItem className="flex items-center gap-3 space-y-0">
                    <FormControl>
                      <Checkbox checked={field.value} onCheckedChange={field.onChange} />
                    </FormControl>
                    <FormLabel className="font-normal">{t.startPaused}</FormLabel>
                  </FormItem>
                )}
              />
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => handleClose(false)}>
                {getTranslations('common').actions.cancel}
              </Button>
              <Button type="submit" disabled={pending || (!isEdit && selectedAccounts.length === 0)}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {isEdit ? getTranslations('common').actions.save : t.createCampaign}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
