/**
 * Stock adjustment dialog — the only write path on the stock screen.
 *
 * `/inventory/adjust` writes both the inventory row and a movement row, so
 * every change keeps its audit trail. That's why the stock grid itself is
 * read-only: an inline cell edit would move the level without the movement.
 *
 * Lifted out of the old stock page unchanged when that page moved to
 * EntityGrid.
 */

import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { adjustStockSchema, type AdjustStockInput } from '@weldsuite/core-api-client/schemas/weldstash';
import { useAdjustWeldstashStock } from '@/hooks/queries/use-weldstash-queries';
import { Button } from '@weldsuite/ui/components/button';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { toast } from 'sonner';
import { getTranslations } from '@/lib/i18n';
import { formSchemaOptions, optionalNumber, optionalText } from '../../lib/form';
import { ProductPicker, WarehousePicker } from '../../components/record-pickers';

export function AdjustStockDialog({
  open,
  onOpenChange,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
}>) {
  const t = getTranslations('common');
  const adjust = useAdjustWeldstashStock();

  const form = useForm<z.input<typeof adjustStockSchema>>({
    resolver: zodResolver(adjustStockSchema, formSchemaOptions()),
    defaultValues: { productId: '', warehouseId: '', delta: 0, reason: '' },
  });

  const onSubmit = async (values: z.input<typeof adjustStockSchema>) => {
    try {
      const parsed = adjustStockSchema.parse(values) as AdjustStockInput;
      await adjust.mutateAsync(parsed);
      const deltaStr = `${values.delta > 0 ? '+' : ''}${values.delta}`;
      toast.success(t.weldstash.stock.toastAdjusted.replace('{delta}', deltaStr));
      onOpenChange(false);
      form.reset();
    } catch (err) {
      toast.error((err as Error).message || t.weldstash.stock.toastAdjustFailed);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t.weldstash.stock.adjustTitle}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="productId">{t.weldstash.stock.labelProduct}</Label>
            <Controller
              control={form.control}
              name="productId"
              render={({ field }) => (
                <ProductPicker
                  id="productId"
                  value={field.value}
                  onChange={(id) => field.onChange(id)}
                  placeholder={t.weldstash.stock.placeholderProduct}
                />
              )}
            />
            {form.formState.errors.productId && (
              <p className="text-xs text-destructive">{form.formState.errors.productId.message}</p>
            )}
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="warehouseId">{t.weldstash.stock.labelWarehouse}</Label>
            <Controller
              control={form.control}
              name="warehouseId"
              render={({ field }) => (
                <WarehousePicker
                  id="warehouseId"
                  value={field.value}
                  onChange={(id) => field.onChange(id)}
                  placeholder={t.weldstash.stock.placeholderWarehouse}
                  // A warehouse managed in Odoo keeps its stock there: nothing can be adjusted here.
                  exclude={(warehouse) => !!warehouse.managedByConnectionId}
                />
              )}
            />
            {form.formState.errors.warehouseId && (
              <p className="text-xs text-destructive">{form.formState.errors.warehouseId.message}</p>
            )}
          </div>
          <div className="grid grid-cols-2 items-start gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="delta">{t.weldstash.stock.labelQuantityChange}</Label>
              <Input id="delta" type="number" step="1" {...form.register('delta', { valueAsNumber: true })} />
              <p className="text-xs text-muted-foreground">{t.weldstash.stock.hintQuantityChange}</p>
              {form.formState.errors.delta && (
                <p className="text-xs text-destructive">{form.formState.errors.delta.message}</p>
              )}
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="unitCost">{t.weldstash.stock.labelUnitCost}</Label>
              <Input id="unitCost" type="number" step="0.01" {...form.register('unitCost', optionalNumber)} />
              {form.formState.errors.unitCost && (
                <p className="text-xs text-destructive">{form.formState.errors.unitCost.message}</p>
              )}
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="lotNumber">{t.weldstash.stock.labelLotNumber}</Label>
            <Input id="lotNumber" {...form.register('lotNumber', optionalText)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="reason">{t.weldstash.stock.labelReason}</Label>
            <Input id="reason" placeholder={t.weldstash.stock.placeholderReason} {...form.register('reason')} />
            {form.formState.errors.reason && (
              <p className="text-xs text-destructive">{form.formState.errors.reason.message}</p>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t.actions.cancel}
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {t.weldstash.stock.applyButton}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
