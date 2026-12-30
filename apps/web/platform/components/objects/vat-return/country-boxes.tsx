/**
 * The boxes of a VAT return that the user copies into the site of the tax
 * office (`features.vatReport`): each with its number and its name on the
 * form, a copy button, and the amounts only the user knows.
 */

import { useEffect, useId, useState } from 'react';
import { Copy, ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { usePermissions } from '@weldsuite/permissions/react';
import { Button } from '@weldsuite/ui/components/button';
import { InfoBanner } from '@weldsuite/ui/components/info-banner';
import { Input } from '@weldsuite/ui/components/input';
import { Label } from '@weldsuite/ui/components/label';
import { TabListRow, TabListScope } from '@/components/objects/_shared/tab-list-row';
import type { VatReturn } from '@/lib/api/domains/weldbooks';
import { copyText } from '@/lib/clipboard';
import { useI18n } from '@/lib/i18n/provider';
import { useWeldbooksFormat } from '@/lib/weldbooks/use-weldbooks-format';
import {
  amountToCopy,
  boxAmount,
  boxesToCopy,
  boxNumber,
  readAmount,
  vatReportForm,
  type VatReportCountry,
  type VatReportForm,
} from '@/lib/weldbooks/vat-report';
import { useUpdateVatBoxes } from './use-vat-return-data';
import { canFileVatReturn } from './vat-return-model';

/** Where the return goes, and that WeldBooks does not send it. */
export function CopyByHandNotice({ country }: Readonly<{ country: VatReportCountry }>) {
  const { t } = useI18n();
  const copy = t.weldbooksVatReport;
  const { portal, portalUrl, note } = copy.countries[country];
  return (
    <>
      <InfoBanner
        variant="info"
        title={copy.byHandTitle.replace('{portal}', portal)}
        action={
          <Button asChild size="sm" variant="outline">
            <a href={portalUrl} target="_blank" rel="noopener noreferrer">
              {copy.openPortal.replace('{portal}', portal)}
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </Button>
        }
      >
        {copy.byHand}
      </InfoBanner>
      {note ? <InfoBanner variant="warning">{note}</InfoBanner> : null}
    </>
  );
}

function BoxRow({
  box,
  label,
  amount,
  copied,
}: Readonly<{ box: string; label: string; amount: number; copied: string }>) {
  const { t } = useI18n();
  const copy = t.weldbooksVatReport;
  const { formatMoney } = useWeldbooksFormat();
  const number = boxNumber(box);
  const labelId = useId();
  return (
    <TabListRow label={label} menuGutter={false}>
      <span className="w-7 flex-shrink-0 text-sm font-medium tabular-nums">
        <span className="sr-only">{copy.box.replace('{number}', number)}</span>
        <span aria-hidden="true">{number}</span>
      </span>
      <span id={labelId} className="min-w-0 flex-1 text-sm">{label}</span>
      <span className="flex-shrink-0 text-right text-sm tabular-nums">{formatMoney(amount)}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="size-7 flex-shrink-0"
        aria-label={copy.copyBox.replace('{number}', number)}
        aria-describedby={labelId}
        onClick={() =>
          copyText(copied, () => toast.success(copy.copiedBox.replace('{number}', number)))
        }
      >
        <Copy className="h-3.5 w-3.5 text-muted-foreground" />
      </Button>
    </TabListRow>
  );
}

/** What the user adds: corrections of returns filed before, or amounts the books do not have. */
function ManualAmounts({ vr, country, form }: Readonly<{ vr: VatReturn; country: VatReportCountry; form: VatReportForm }>) {
  const { t } = useI18n();
  const copy = t.weldbooksVatReport;
  const { manual: labels, manualTitle, manualHint } = copy.countries[country];
  const id = useId();
  const update = useUpdateVatBoxes(vr.id);
  const stored = form.manual.map((key) => {
    const amount = boxAmount(vr.rubrieken, key);
    return amount === 0 ? '' : amountToCopy(amount, form);
  });
  const storedKey = stored.join('|');
  const [typed, setTyped] = useState<readonly string[]>(stored);
  const [checked, setChecked] = useState(false);
  // A recalculation or another member's change replaces what is shown.
  useEffect(() => {
    setTyped(storedKey.split('|'));
    setChecked(false);
  }, [storedKey]);

  const amounts = typed.map(readAmount);
  const save = () => {
    setChecked(true);
    if (amounts.includes(null)) return;
    update.mutate(Object.fromEntries(form.manual.map((key, index) => [key, amounts[index] ?? 0])), {
      onSuccess: () => toast.success(copy.saved),
      onError: (error) => toast.error(copy.saveFailed, { description: error instanceof Error ? error.message : undefined }),
    });
  };

  return (
    <form
      className="space-y-3 p-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div>
        <h3 className="text-sm font-medium">{manualTitle}</h3>
        <p className="mt-1 text-xs text-muted-foreground">{manualHint}</p>
      </div>
      {form.manual.map((key, index) => {
        const invalid = checked && amounts[index] === null;
        return (
          <div key={key} className="space-y-1.5">
            <Label htmlFor={`${id}-${key}`}>{labels[key]}</Label>
            <Input
              id={`${id}-${key}`}
              inputMode="decimal"
              autoComplete="off"
              className="max-w-40 text-right tabular-nums"
              value={typed[index] ?? ''}
              placeholder={amountToCopy(0, form)}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? `${id}-${key}-error` : undefined}
              onBlur={() => setChecked(true)}
              onChange={(event) => setTyped(typed.map((value, other) => (other === index ? event.target.value : value)))}
            />
            {invalid ? (
              <p id={`${id}-${key}-error`} role="alert" className="text-sm text-destructive">
                {copy.invalidAmount}
              </p>
            ) : null}
          </div>
        );
      })}
      <Button type="submit" size="sm" variant="outline" disabled={update.isPending || typed.join('|') === storedKey}>
        {copy.save}
      </Button>
    </form>
  );
}

export function CountryBoxesTab({ vr, country }: Readonly<{ vr: VatReturn; country: VatReportCountry }>) {
  const { t } = useI18n();
  const { can } = usePermissions();
  const copy = t.weldbooksVatReport;
  const labels = copy.countries[country];
  const form = vatReportForm(country);
  const [showEmpty, setShowEmpty] = useState(false);
  const text = boxesToCopy(vr.rubrieken, form);
  const groups = form.groups
    .map((group) => ({
      ...group,
      boxes: group.boxes.filter((box) => showEmpty || boxAmount(vr.rubrieken, box) !== 0),
    }))
    .filter((group) => group.boxes.length > 0);

  return (
    <TabListScope>
      <div className="space-y-3 p-4">
        {canFileVatReturn(vr.status) ? <CopyByHandNotice country={country} /> : null}
        <div className="flex flex-wrap items-center gap-2">
          {text ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => copyText(text, () => toast.success(copy.copiedAll))}
            >
              <Copy className="h-3.5 w-3.5" />
              {copy.copyAll}
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="ghost" onClick={() => setShowEmpty(!showEmpty)}>
            {showEmpty ? copy.hideEmpty : copy.showEmpty}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">{text ? copy.emptyBoxes : copy.nothing}</p>
      </div>
      {groups.map((group) => (
        <section key={group.key} aria-label={labels.groups[group.key]}>
          <h3 className="border-b border-gray-200/70 px-4 pb-2 pt-4 text-xs font-medium text-muted-foreground dark:border-border">
            {labels.groups[group.key]}
          </h3>
          {group.boxes.map((box) => (
            <BoxRow
              key={box}
              box={box}
              label={labels.boxes[box] ?? ''}
              amount={boxAmount(vr.rubrieken, box)}
              copied={amountToCopy(boxAmount(vr.rubrieken, box), form, group.amounts)}
            />
          ))}
        </section>
      ))}
      {canFileVatReturn(vr.status) && can('reports:update') ? (
        <ManualAmounts vr={vr} country={country} form={form} />
      ) : null}
    </TabListScope>
  );
}
