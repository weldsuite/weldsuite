import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from '@weldsuite/ui/components/form';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { MemberSelect } from '@/components/team/member-select';
import { getTranslations } from '@/lib/i18n';
import { isFeatureAvailable } from '@/lib/edition';
import { useInstalledApps } from '@/hooks/use-installed-apps';
import { useGenerateWeldstashPickList, useWeldstashWarehouses } from '@/hooks/queries/use-weldstash-queries';
import { memberDisplayName, useTeamDirectory } from '@/hooks/queries/use-team-directory-queries';
import { commerceKeys } from '@/hooks/queries/use-commerce-queries';
import { hasApp } from '../lib/order-pick';
import { OrderPicker } from './order-picker';

interface GeneratePickListDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Set when opened from an order: that order is picked, so there is nothing to choose. */
  order?: { id: string; orderNumber: string };
}

const schema = z.object({
  orderId: z.string().min(1),
  warehouseId: z.string(),
  assignedTo: z.string(),
});

type FormValues = z.infer<typeof schema>;

export function GeneratePickListDialog({ open, onOpenChange, order }: Readonly<GeneratePickListDialogProps>) {
  const t = getTranslations('common').weldstash.pickLists;
  const generate = useGenerateWeldstashPickList();
  const warehouses = useWeldstashWarehouses({ limit: 100 });
  const members = useTeamDirectory();
  const queryClient = useQueryClient();
  const { can } = usePermissions();
  const { data: apps } = useInstalledApps();

  // Why orders can't be listed here, if they can't: the list is WeldCommerce's.
  let ordersUnavailable: string | null = null;
  if (!order && apps) {
    if (!isFeatureAvailable('commerce') || !hasApp(apps, 'weldcommerce')) ordersUnavailable = t.commerceMissing;
    else if (!can('orders:read')) ordersUnavailable = t.ordersForbidden;
  }

  const form = useForm<FormValues>({
    resolver: zodResolver(schema, { error: () => t.orderRequired }),
    defaultValues: { orderId: order?.id ?? '', warehouseId: '', assignedTo: '' },
  });

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await generate.mutateAsync({
        orderId: values.orderId,
        warehouseId: values.warehouseId || undefined,
        assignedTo: values.assignedTo || undefined,
        assignedToName: memberDisplayName(members.data?.data, values.assignedTo),
      });
      // Generating moves the order's fulfillment status on.
      void queryClient.invalidateQueries({ queryKey: commerceKeys.all });
      toast.success(t.toastGenerated);
      onOpenChange(false);
      form.reset();
    } catch (err) {
      toast.error((err as Error).message || t.toastGenerateFailed);
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.generateTitle}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={onSubmit} className="space-y-4">
            {order ? (
              <p className="text-sm">
                <span className="text-muted-foreground">{t.labelOrder}</span> {order.orderNumber}
              </p>
            ) : null}
            {ordersUnavailable ? <InfoBanner variant="info">{ordersUnavailable}</InfoBanner> : null}
            {!order && !ordersUnavailable ? (
              <FormField
                control={form.control}
                name="orderId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t.labelOrder}</FormLabel>
                    <FormControl>
                      <OrderPicker value={field.value} onChange={field.onChange} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            ) : null}
            <FormField
              control={form.control}
              name="warehouseId"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.labelWarehouse}</FormLabel>
                  <FormControl>
                    <select
                      className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-sm"
                      {...field}
                    >
                      <option value="">{t.defaultWarehouse}</option>
                      {(warehouses.data?.data ?? []).map((wh) => (
                        <option key={wh.id} value={wh.id}>
                          {wh.name}
                        </option>
                      ))}
                    </select>
                  </FormControl>
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name="assignedTo"
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t.labelAssignee}</FormLabel>
                  <FormControl>
                    <MemberSelect value={field.value} onChange={field.onChange} placeholder={t.unassigned} />
                  </FormControl>
                </FormItem>
              )}
            />
            <DialogFooter>
              <Button type="submit" disabled={generate.isPending || !!ordersUnavailable}>
                {t.newPickList}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
