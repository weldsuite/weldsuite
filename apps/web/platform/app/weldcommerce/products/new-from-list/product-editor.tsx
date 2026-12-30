/**
 * One filled-in product: every field says where it came from, and a change is
 * saved as soon as the person leaves the field.
 */
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { useCan } from '@weldsuite/permissions/react';
import { ImageOff } from 'lucide-react';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { Textarea } from '@weldsuite/ui/components/textarea';
import type { NewProduct } from '@weldsuite/app-api-client/schemas/commerce-assistant';
import { useUpdateWeldstashProduct } from '@/hooks/queries/use-weldstash-queries';
import type { VatCategory } from '@/hooks/queries/use-commerce-queries';
import { useI18n } from '@/lib/i18n/provider';
import { cn } from '@/lib/utils';
import { fill } from '../../lib/text';
import { VatCategorySelect } from '../components/vat-category-select';

type Source = keyof NewProduct['sources'];
type TextField = 'name' | 'description' | 'sku' | 'barcode' | 'price' | 'costPrice';

function FieldHead({ id, label, product, field }: Readonly<{ id: string; label: string; product: NewProduct; field: Source }>) {
  const { t } = useI18n();
  const source = product.sources[field];
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-2">
      <Label htmlFor={id}>{label}</Label>
      {source ? (
        <span className={cn('text-xs text-muted-foreground', source === 'guess' && 'font-medium text-agent-ink')}>
          {t.weldcommerceAssistant.newProducts.source[source]}
        </span>
      ) : null}
    </div>
  );
}

const MONEY: readonly TextField[] = ['price', 'costPrice'];

export function ProductEditor({ product, onSaved }: Readonly<{ product: NewProduct; onSaved: () => void }>) {
  const { t } = useI18n();
  const copy = t.weldcommerceAssistant.newProducts;
  const canUpdate = useCan('products:update');
  const update = useUpdateWeldstashProduct();
  const ids = { name: useId(), description: useId(), price: useId(), costPrice: useId(), sku: useId(), barcode: useId(), category: useId(), vat: useId(), hs: useId() };
  const initial = (): Record<TextField, string> => ({
    name: product.name,
    description: product.description ?? '',
    sku: product.sku ?? '',
    barcode: product.barcode ?? '',
    price: product.price === null ? '' : product.price.toFixed(2),
    costPrice: product.costPrice === null ? '' : product.costPrice.toFixed(2),
  });
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState(initial);

  const save = (data: Record<string, unknown>, done?: () => void) =>
    update.mutate(
      { id: product.id, data },
      {
        onSuccess: () => {
          done?.();
          onSaved();
        },
        onError: () => toast.error(copy.saveFailed),
      },
    );

  const leave = (field: TextField) => {
    const value = values[field].trim();
    if (value === saved[field].trim()) return;
    let data: unknown = value;
    if (MONEY.includes(field)) {
      const parsed = Number(value.replace(',', '.'));
      if (value !== '' && (Number.isNaN(parsed) || parsed < 0)) return setValues((now) => ({ ...now, [field]: saved[field] }));
      // A cost price can be cleared; a price cannot be empty.
      if (value === '' && field === 'price') return setValues((now) => ({ ...now, price: saved.price }));
      data = value === '' ? null : parsed;
    } else if ((field === 'name' || field === 'sku' || field === 'barcode') && value === '') {
      return setValues((now) => ({ ...now, [field]: saved[field] }));
    }
    save({ [field]: data }, () => setSaved((now) => ({ ...now, [field]: value })));
  };

  const field = (name: TextField) => ({
    id: ids[name],
    value: values[name],
    readOnly: !canUpdate,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues((now) => ({ ...now, [name]: event.target.value })),
    onBlur: () => leave(name),
  });

  return (
    <div className="space-y-4">
      <header className="space-y-1">
        <h1 className="break-words text-[29px] font-medium leading-tight tracking-tight">{product.name}</h1>
        <p className="text-sm text-muted-foreground">{copy.notLive}</p>
        {product.check.length > 0 ? (
          <p className="text-sm font-medium text-agent-ink">{fill(copy.check, { fields: product.check.map((key) => copy.checkFields[key]).join(', ') })}</p>
        ) : null}
      </header>
      <div className="grid gap-6 xl:grid-cols-[18rem_minmax(0,1fr)]">
        <div className="space-y-3">
          {product.imageUrl ? (
            <img src={product.imageUrl} alt="" className="aspect-square w-full rounded-2xl border object-cover" />
          ) : (
            <div className="flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-2xl border bg-muted/30 text-sm text-muted-foreground">
              <ImageOff aria-hidden="true" className="size-6" />
              {copy.noImage}
            </div>
          )}
          <div className="space-y-2 rounded-2xl border bg-card p-4">
            <FieldHead id={ids.price} label={copy.fields.price} product={product} field="price" />
            <Input {...field('price')} inputMode="decimal" className="text-lg font-medium tabular-nums" />
            <p className="text-[13px] text-muted-foreground">
              {[
                product.margin === null ? null : fill(copy.keepPercent, { percent: Math.round(product.margin) }),
                product.usualMargin === null ? null : fill(copy.usual, { percent: Math.round(product.usualMargin) }),
              ]
                .filter(Boolean)
                .join(' ')}
            </p>
            <FieldHead id={ids.costPrice} label={copy.fields.costPrice} product={product} field="costPrice" />
            <Input {...field('costPrice')} inputMode="decimal" className="tabular-nums" />
          </div>
        </div>
        <div className="grid content-start gap-4 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <FieldHead id={ids.name} label={copy.fields.name} product={product} field="name" />
            <Input {...field('name')} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <FieldHead id={ids.description} label={copy.fields.description} product={product} field="description" />
            <Textarea {...field('description')} className="field-sizing-content max-h-60 min-h-28 w-full" />
          </div>
          <div className="space-y-1.5">
            <FieldHead id={ids.category} label={copy.fields.category} product={product} field="category" />
            <Input id={ids.category} value={product.categoryName ?? ''} readOnly />
          </div>
          <div className="space-y-1.5">
            <FieldHead id={ids.vat} label={copy.fields.vatCategory} product={product} field="vatCategory" />
            <VatCategorySelect id={ids.vat} value={(product.vatCategory as VatCategory | null) ?? null} disabled={!canUpdate} onChange={(vatCategory) => vatCategory && save({ vatCategory })} />
          </div>
          <div className="space-y-1.5">
            <FieldHead id={ids.sku} label={copy.fields.sku} product={product} field="sku" />
            <Input {...field('sku')} />
          </div>
          <div className="space-y-1.5">
            <FieldHead id={ids.barcode} label={copy.fields.barcode} product={product} field="barcode" />
            <Input {...field('barcode')} />
          </div>
          <div className="space-y-1.5">
            <FieldHead id={ids.hs} label={copy.fields.hsCode} product={product} field="hsCode" />
            <Input id={ids.hs} value={product.hsCode ?? ''} readOnly />
          </div>
        </div>
      </div>
    </div>
  );
}
