import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect, useState } from 'react';
import { z } from 'zod';
import {
  DEFAULT_LOW_STOCK_THRESHOLD,
  createProductSchema,
  type CreateProductInput,
  type UpdateProductInput,
  type WeldstashProduct,
} from '@weldsuite/core-api-client/schemas/weldstash';
import { useCreateWeldstashProduct, useUpdateWeldstashProduct } from '@/hooks/queries/use-weldstash-queries';
import { Button } from '@weldsuite/ui/components/button';
import { FieldError } from '@weldsuite/ui/components/field';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@weldsuite/ui/components/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@weldsuite/ui/components/select';
import { toast } from 'sonner';
import { CurrencySelect } from '@/components/currency-select';
import { getTranslations } from '@/lib/i18n';
import { isVatCategory } from '@/app/weldcommerce/lib/vat';
import {
  CURRENCY_CODE,
  clearableNumber,
  formSchemaOptions,
  optionalNumber,
  optionalText,
} from '../../lib/form';
import { useProductDefaults } from '../../lib/use-product-defaults';
import { ProductImagesField, type ProductImage } from './product-images-field';
import { ProductTaxFields } from './product-tax-fields';
import { VatCategorySelect } from '@/app/weldcommerce/products/components/vat-category-select';
import {
  hasInvalidCustomCode,
  initialTaxState,
  productTaxPayload,
  storedProductTax,
  type ProductTaxState,
} from './product-tax';

/** The API's product schema, with the currency held to a three-letter code. */
const productFormSchema = createProductSchema.extend({
  currency: z.string().regex(CURRENCY_CODE).optional(),
});

type FormValues = z.input<typeof productFormSchema>;

const FALLBACK_CURRENCY = 'EUR';

/** What an edit emptied, in the API's terms: what a form leaves out is kept, so clearing has to be said. */
function clearedFields(product: WeldstashProduct, values: FormValues, images: ProductImage[]): UpdateProductInput {
  return {
    ...(!values.sku && product.sku ? { sku: '' } : {}),
    ...(values.costPrice === undefined && product.costPrice != null ? { costPrice: null } : {}),
    ...(images.length === 0 && product.images?.length ? { images: [], featuredImageUrl: null } : {}),
  };
}

/**
 * Create + edit form for a product. With the list on the simple table there is
 * no inline cell editing, so this dialog is the primary edit path.
 *
 * Every optional input reads blank as "not given" (`../../lib/form`), and every
 * field shows its own error: a check that fails without a message on screen
 * leaves a Create button that seems to do nothing.
 */
export function ProductDialog({
  open,
  onOpenChange,
  product,
  showVatCategory = false,
}: Readonly<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product?: WeldstashProduct;
  /** WeldCommerce sells the product: the EU VAT category is asked too (WeldStash leaves it alone). */
  showVatCategory?: boolean;
}>) {
  const t = getTranslations('weldstash');
  const tc = getTranslations('common');
  const tw = getTranslations('commerce');
  const isEdit = !!product;
  const create = useCreateWeldstashProduct();
  const update = useUpdateWeldstashProduct();
  const defaults = useProductDefaults();

  const form = useForm<FormValues>({
    resolver: zodResolver(productFormSchema, formSchemaOptions()),
    defaultValues: product
      ? {
          name: product.name,
          sku: product.sku || undefined,
          barcode: product.barcode ?? undefined,
          description: product.description ?? undefined,
          price: Number(product.price ?? 0),
          costPrice: product.costPrice != null ? Number(product.costPrice) : undefined,
          currency: product.currency || undefined,
          status: (product.status as 'active' | 'inactive' | 'draft') ?? 'active',
          brand: product.brand ?? undefined,
          vendor: product.vendor ?? undefined,
          lowStockThreshold: product.lowStockThreshold ?? null,
          trackInventory: product.trackInventory ?? undefined,
          featuredImageUrl: product.featuredImageUrl ?? undefined,
          images: product.images ?? undefined,
          vatCategory: isVatCategory(product.vatCategory) ? product.vatCategory : undefined,
        }
      : { name: '', price: 0, status: 'active', lowStockThreshold: DEFAULT_LOW_STOCK_THRESHOLD, currency: defaults.currency ?? undefined, vatCategory: showVatCategory ? 'standard' : undefined },
  });
  const { errors } = form.formState;

  // A new product is priced in the workspace's currency, not the database's
  // USD default; without a legal entity that is EUR, as for a purchase order.
  // The entities may arrive after the form mounted; a currency the person
  // already typed is kept.
  useEffect(() => {
    if (isEdit || defaults.isLoading) return;
    if (!form.getValues('currency')) form.setValue('currency', defaults.currency ?? FALLBACK_CURRENCY);
  }, [isEdit, defaults.isLoading, defaults.currency, form]);

  // The sales tax fields are not form inputs: `product-tax.ts` keeps their state
  // and works out which of them to send, so a save that doesn't touch them
  // leaves the stored tax code alone. They are US sales tax codes, so they
  // only show for a workspace with a US entity.
  const storedTax = storedProductTax(product);
  const [tax, setTax] = useState<ProductTaxState>(() => initialTaxState(storedTax));
  const [taxChecked, setTaxChecked] = useState(false);

  // Images are an array field, so they're controlled by hand rather than via
  // `register`. `watch` keeps the editor in sync with form state (including a
  // reset after submit).
  const images = (form.watch('images') ?? []) as ProductImage[];

  const onSubmit = async (values: FormValues) => {
    if (defaults.salesTax && tax.taxable && hasInvalidCustomCode(tax)) {
      setTaxChecked(true);
      return;
    }
    try {
      // `featuredImageUrl` is derived, never entered: the first image wins.
      // Keeping the column in step here means no consumer has to know the
      // ordering convention.
      const withMedia: FormValues = {
        ...values,
        featuredImageUrl: images[0]?.url,
        images: images.length > 0 ? images : undefined,
        ...(defaults.salesTax ? productTaxPayload(storedTax, tax) : {}),
      };
      const parsed = createProductSchema.parse(withMedia) as CreateProductInput;
      if (isEdit && product) {
        const data: UpdateProductInput = { ...parsed, ...clearedFields(product, values, images) };
        await update.mutateAsync({ id: product.id, data });
        toast.success(t.products.toastUpdated);
      } else {
        await create.mutateAsync(parsed);
        toast.success(t.products.toastCreated);
      }
      onOpenChange(false);
      form.reset();
    } catch (err) {
      toast.error((err as Error).message || t.common.saveFailed);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? t.products.editTitle : t.products.newTitle}</DialogTitle>
        </DialogHeader>
        <form onSubmit={form.handleSubmit(onSubmit)} className="grid gap-3" noValidate>
          <div className="grid gap-1.5">
            <Label htmlFor="name">{t.fields.name}</Label>
            <Input id="name" aria-invalid={!!errors.name || undefined} {...form.register('name')} />
            <FieldError className="text-xs" errors={[errors.name]} />
          </div>
          <div className="grid grid-cols-2 items-start gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="sku">{t.fields.sku}</Label>
              <Input id="sku" aria-invalid={!!errors.sku || undefined} {...form.register('sku', optionalText)} />
              <FieldError className="text-xs" errors={[errors.sku]} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="barcode">{t.fields.barcode}</Label>
              <Input id="barcode" aria-invalid={!!errors.barcode || undefined} {...form.register('barcode')} />
              <FieldError className="text-xs" errors={[errors.barcode]} />
            </div>
          </div>
          <div className="grid grid-cols-3 items-start gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="price">{t.fields.price}</Label>
              <Input
                id="price"
                type="number"
                step="0.01"
                min="0"
                aria-invalid={!!errors.price || undefined}
                {...form.register('price', optionalNumber)}
              />
              <FieldError className="text-xs" errors={[errors.price]} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="costPrice">{t.fields.costPrice}</Label>
              <Input
                id="costPrice"
                type="number"
                step="0.01"
                min="0"
                aria-invalid={!!errors.costPrice || undefined}
                {...form.register('costPrice', optionalNumber)}
              />
              <FieldError className="text-xs" errors={[errors.costPrice]} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="currency">{t.fields.currency}</Label>
              <CurrencySelect
                id="currency"
                value={form.watch('currency') ?? ''}
                aria-invalid={!!errors.currency || undefined}
                onChange={(event) => form.setValue('currency', event.target.value, { shouldDirty: true, shouldValidate: true })}
              />
              {/* The schema's own check has no message; the map would say "not valid". */}
              <FieldError className="text-xs">{errors.currency ? t.validation.currencyCode : null}</FieldError>
            </div>
          </div>
          <div className="grid grid-cols-3 items-start gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="brand">{t.fields.brand}</Label>
              <Input id="brand" aria-invalid={!!errors.brand || undefined} {...form.register('brand')} />
              <FieldError className="text-xs" errors={[errors.brand]} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="lowStockThreshold">{t.fields.lowStockAt}</Label>
              <Input
                id="lowStockThreshold"
                type="number"
                min="0"
                step="1"
                aria-invalid={!!errors.lowStockThreshold || undefined}
                {...form.register('lowStockThreshold', clearableNumber)}
              />
              <FieldError className="text-xs" errors={[errors.lowStockThreshold]} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="status">{t.fields.status}</Label>
              <Select
                defaultValue={form.getValues('status') ?? 'active'}
                onValueChange={(v) => form.setValue('status', v as 'active' | 'inactive' | 'draft')}
              >
                <SelectTrigger id="status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="active">{t.status.active}</SelectItem>
                  <SelectItem value="draft">{t.status.draft}</SelectItem>
                  <SelectItem value="inactive">{t.status.inactive}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="description">{t.fields.description}</Label>
            <Textarea id="description" rows={3} {...form.register('description')} />
            <FieldError className="text-xs" errors={[errors.description]} />
          </div>
          <ProductImagesField
            value={images}
            onChange={(next) => form.setValue('images', next, { shouldDirty: true })}
          />
          {showVatCategory ? (
            <div className="grid gap-1.5">
              <Label htmlFor="vatCategory">{tw.products.vat.label}</Label>
              <VatCategorySelect
                id="vatCategory"
                value={form.watch('vatCategory') ?? 'standard'}
                onChange={(category) => form.setValue('vatCategory', category ?? 'standard', { shouldDirty: true })}
              />
              <p className="text-xs text-muted-foreground">{tw.products.vat.hint}</p>
            </div>
          ) : null}
          {defaults.salesTax ? (
            <ProductTaxFields state={tax} onChange={setTax} showErrors={taxChecked} />
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {tc.actions.cancel}
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {isEdit ? tc.actions.save : tc.actions.create}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
